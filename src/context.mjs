// One context per command run: the streams, the palette, the layer client (every read and write goes to /v1, so every call
// is metered by the layer and listed here with its status and time), the key and where it came from, and the flags every
// command shares. Commands receive it and never reach for process.* themselves, so tests pass fakes for all of it.
import { createTerm } from '@taifoon/term';
import { DEFAULT_LAYER, TIMEOUT_MS } from './api.mjs';
import { brand, setWidth } from './brand.mjs';
import { defaultExec, loadConfig, prefixOf, profileOf, resolveKey, signerOf } from './config.mjs';

/** Split argv into positionals and --flags (values for the named value flags; booleans otherwise). */
export function parseFlags(argv, valued = []) {
  const pos = []; const f = {};
  const V = new Set(['layer', 'key', 'profile', ...valued]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = (eq > 0 ? a.slice(2, eq) : a.slice(2));
      if (eq > 0) f[name] = a.slice(eq + 1);
      else if (V.has(name) && i + 1 < argv.length && !argv[i + 1].startsWith('--')) f[name] = argv[++i];
      else f[name] = true;
    } else pos.push(a);
  }
  return { pos, f };
}

export function makeContext(io, f, version) {
  const out = io.out ?? process.stdout; const err = io.err ?? process.stderr; const env = io.env ?? process.env;
  const exec = io.exec ?? defaultExec;
  const json = !!f.json;
  const color = f['no-color'] ? false : undefined;
  const p = brand(out, env, color === false ? false : undefined);
  const width = setWidth(out, env);
  const t = createTerm({ out, env, color, quiet: json });
  const et = createTerm({ out: err, env, color });
  const cfg = io.cfg ?? loadConfig(env);
  const profile = f.profile ?? env.TAIFOON_PROFILE ?? cfg.profile ?? 'default';
  const prof = profileOf(cfg, profile);
  const signer = signerOf(env, cfg);
  const base = String(f.layer ?? env.TAIFOON_LAYER ?? prof.layer ?? DEFAULT_LAYER).replace(/\/$/, '');
  let host; try { host = new URL(base).host; } catch { host = null; }
  const fetchImpl = io.fetch ?? globalThis.fetch;
  const now = io.now ?? (() => Date.now());
  const calls = [];
  let keyInfo = null;
  let lastRefused = null; // _CLI_FINISH_v1_: the last answer the layer refused, so a failure line can name what to run next
  const ctx = {
    io, out, err, env, exec, json, p, t, et, width, cfg, profile, prof, signer, base, host, now, version, f, calls,
    tty: !!out.isTTY && !json,
    /** the key for this run (resolved once, lazily: a guest command never touches a store) */
    key() { if (!keyInfo) keyInfo = resolveKey({ flag: typeof f.key === 'string' ? f.key : null, env, prof, exec, signer }); return keyInfo.key; },
    keyInfo() { ctx.key(); return { source: keyInfo.source, prefix: prefixOf(keyInfo.key), error: keyInfo.error ?? null }; },
    /** one call to the layer, or to a seller's own https door (an absolute URL). opts: { method, body, key: false (never send the
     *  key), headers, quiet } → { status, json, ms }. The key goes only to the layer's own host, never to a door elsewhere. */
    async call(path, opts = {}) {
      const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
      const url = /^https:\/\//.test(path) ? path : base + path;
      let onLayer = false; try { onLayer = new URL(url).host === host; } catch { onLayer = false; } // a URL that does not parse is no layer host
      const k = opts.key === false || !onLayer ? null : ctx.key();
      const t0 = now();
      const spin = !opts.quiet && ctx.tty ? t.spinner(`${method} ${url.replace(/^https?:\/\//, '')}`) : null;
      let status = null; let body = null; let error = null; let taifoon = null;
      try {
        const r = await fetchImpl(url, {
          method, signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS * 3),
          headers: { accept: 'application/json', 'user-agent': `taifoon-cli/${version}`, ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(k ? { 'x-api-key': k } : {}), ...(opts.headers ?? {}) },
          ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        });
        status = r.status; body = await r.json().catch(() => null);
        // _JOIN_SETTLE_v1_: the gateway's receipt headers (the relay's pipe envelope, its bundle, the fee), kept for the caller
        const hv = (n) => r.headers?.get?.(n) ?? null;
        const env = hv('x-taifoon-envelope'); if (env) taifoon = { envelope: env, bundle: hv('x-taifoon-bundle'), receipt: hv('x-taifoon-receipt-pipe'), fee: hv('x-taifoon-fee') };
      } catch (e) { error = e?.name === 'TimeoutError' ? 'timed out' : (e?.message ?? 'no answer'); }
      spin?.stop();
      const ms = now() - t0;
      calls.push({ method, path, status, ms, ...(error ? { error } : {}) });
      if (status !== null && (status >= 400 || body?.ok === false)) lastRefused = { status, body };
      if (!opts.quiet && !json && f.verbose) t.called(status, ms, error);
      return { status, json: body, ms, ok: status !== null && status >= 200 && status < 300 && body?.ok !== false, error, ...(taifoon ? { taifoon } : {}) };
    },
    get: (path, o) => ctx.call(path, { ...o, method: 'GET' }),
    post: (path, body, o) => ctx.call(path, { ...o, method: 'POST', body }),
    /** --json: one JSON value, with the calls this run made (the metering the layer also records) */
    emit(v) { out.write(JSON.stringify({ ...v, calls }) + '\n'); },
    line: (s = '') => { if (!json) out.write(s + '\n'); },
    /** a failure line, always with what to run next (the layer's own next_step when it sends one); see nextStep */
    fail: (s, o = {}) => { et.fail(withNext(String(s), { cmd: ctx.cmd, keyed: Boolean(keyInfo?.key), ...(o.status !== undefined || o.body !== undefined ? o : lastRefused ?? {}) })); },
    /** ask y/N on a TTY; refuse (false) when there is no TTY or --yes was not given in a pipe */
    async confirm(q) {
      if (f.yes === true) return true;
      const input = io.stdin ?? process.stdin;
      if (!input.isTTY) return false;
      out.write(`  ${p.you(q)} ${p.faint('[y/N]')} `);
      const ans = await readLine(input);
      return /^y(es)?$/i.test(ans.trim());
    },
    /** ask for one line on a TTY (a menu choice, a label); null without a TTY */
    async ask(q) {
      const input = io.stdin ?? process.stdin;
      if (!input.isTTY) return null;
      out.write(`  ${p.you(q)} `);
      return (await readLine(input)).trim();
    },
    /** read one hidden line from a TTY (a pasted key); null without a TTY */
    async secret(q) {
      const input = io.stdin ?? process.stdin;
      if (!input.isTTY || typeof input.setRawMode !== 'function') return null;
      out.write(`  ${p.you(q)} `);
      return readHidden(input, out);
    },
  };
  return ctx;
}

const CMD_RE = /(^|[\s(·:])taifoon [a-z]|https?:\/\/|--[a-z]/;
const cliOf = (c) => (typeof c === 'string' ? c.replace(/^npx\s+@taifoon\/cli(@\S+)?\s*/, 'taifoon ').trim() : null);
/**
 * _CLI_FINISH_v1_ (owner 2026-10-17: every error a terminal user sees says what to run): a failure line that names no command, URL or
 * flag gets one. Order: the layer's own next_step.cli (or its get_key.cli for a keyless caller); then by status: 401 → login --free,
 * 402 → balance / buy, 403 → role (what this key may do); else the command's own usage.
 */
export function nextStep({ status, body, cmd, keyed } = {}) {
  const b = body?.body && typeof body.body === 'object' ? body.body : body;
  const ns = b?.next_step;
  const own = cliOf(ns?.cli) ?? (keyed ? null : cliOf(b?.get_key?.cli));
  if (own && !(keyed && /login --free/.test(own))) return own;
  const st = body?.status ?? status;
  if (st === 401 || (!keyed && /key_required|needs a (relayer )?key/.test(JSON.stringify(b ?? '')))) return 'taifoon login --free';
  if (st === 402 || /not_paid|covers? \d|balance/.test(b?.error ?? '')) return 'taifoon balance · taifoon buy <dollars>';
  if (st === 403) return 'taifoon role (what this key may do) · taifoon buy plans';
  return cmd ? `taifoon ${cmd} --help` : 'taifoon help';
}
export function withNext(s, o) {
  if (CMD_RE.test(s)) return s;
  return `${s} · next: ${nextStep(o)}`;
}

function readLine(input) {
  return new Promise((resolve) => {
    let buf = '';
    // a line, or whatever came before the input ended (ctrl-d, a closed pipe): a prompt never waits on a stream that is gone
    const done = (v) => { input.off('data', on); input.off('end', end); input.pause?.(); resolve(v); };
    const on = (d) => { buf += d.toString('utf8').replace(/\u0004/g, ''); const i = buf.indexOf('\n'); if (i >= 0) done(buf.slice(0, i)); };
    const end = () => done(buf);
    input.resume?.(); input.on('data', on); input.once('end', end);
  });
}
function readHidden(input, out) {
  return new Promise((resolve) => {
    let buf = '';
    input.setRawMode(true); input.resume();
    const on = (d) => {
      for (const ch of d.toString('utf8')) {
        if (ch === '\r' || ch === '\n') { input.setRawMode(false); input.off('data', on); input.pause(); out.write('\n'); return resolve(buf); }
        if (ch === '\u0003') { input.setRawMode(false); input.off('data', on); input.pause(); out.write('\n'); return resolve(null); }
        if (ch === '\u007f') buf = buf.slice(0, -1); else buf += ch;
      }
    };
    input.on('data', on);
  });
}

/** 12,345 */
export const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US') : v === null || v === undefined ? '—' : String(v));
