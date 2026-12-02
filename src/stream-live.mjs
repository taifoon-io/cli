// _STREAM_LIVE_v2_ — `taifoon stream` (also `stream live`, `stream subscribe`): the live view of the coordination layer.
// The pipe (GET /v1/pipe/stream, server-sent events) is the default: keyless it shows the public kinds in short sessions; with a key,
// your own envelopes too. --all adds the coord stream's lanes (GET /v1/stream: job, action, flow, root, jev, pool, quota) into the same
// view; --headers adds the block headers as they are collected per chain (GET /v1/root/chains every 10 s). Rendering, filters,
// measures and the masters column are @taifoon/term/stream, the same view `taifoon-sdk coord stream` uses.
//
// What the viewer sees is the key's entitlement (_ELISION_RULE_v1_, term/stream): a key that bought the package (GET /v1/access/key:
// tier paid or plan) sees whole ids, the whole genome and, with --seal-key-file, sealed bodies opened; a public viewer or a free key
// sees ids elided with a buy hint. --short / --wide are display preferences on top.
//
// Reconnect is the canonical rule (LaserStream's, coord register/wiring.json stream-reconnect): a FIXED 5 s wait, at most 240
// attempts in a row, the count resets on progress, resume from the cursor + 1; only a refusal of the caller (401/403/404/410) is
// final. Duplicates are dropped by a bounded cache (Firedancer's tcache) instead of "seq below the last", which lost batch markers and
// folded leaves (they carry an older move's seq). --order time merges the sources by event time (opt-in; stream-order.mjs).
import { createStreamView, filtersOf, passes, mastersOf, mastersTable, entitlementOf, elided, streamPalette } from '@taifoon/term/stream';
import { colorOn } from '@taifoon/term';
import { laneTally, footerOf, lanesTable, knownLanes } from './lane-stats.mjs';
import { orderer, idOf, ORDERS, DRAIN_EVERY_MS } from './stream-order.mjs';
export { filtersOf, passes }; // the one filter (term/stream), the SDK's coord stream uses it too

export const RECONNECT_MS = 5000; export const RECONNECT_CAP = 240;
/** _GAPLESS_v1_ idle watchdog (taifoon-sdk IDLE_MS): no event for three heartbeats (15 s each) ends the session like a close */
export const IDLE_MS = 45_000;
/** how long a session alive on heartbeats only must last to be healthy (taifoon-sdk HEARTBEAT_ALIVE_MS) */
export const HEARTBEAT_ALIVE_MS = 20_000;
/** the statuses that end a stream for good; everything else (5xx, 429, a dropped connection) retries on the fixed rule */
export const FINAL = new Set([401, 403, 404, 410]);
export const RECONNECT_RULE = 'laserstream:fixed_ms=5000:cap=240:reset_on_progress:resume_last_seq_plus_1:refusal_final';
export const DEDUPE_WINDOW = 4096;
/** the moves: what advances the move cursor */
export const MOVE_EVENTS = new Set(['envelope', 'ack', 'lost', 'dropped', 'message']);
/** what folds moves: a batch marker or a folded leaf carries the seq of an older move (coordpipe fold.rs) */
export const FOLD_EVENTS = new Set(['batch', 'leaf']);
/** frames that keep a connection alive but carry no content (they are never deduped or kept as lane state) */
export const NO_CONTENT = new Set(['hello', 'heartbeat', 'ping', 'pong', 'tick', 'lag']);
/** _GAPLESS_v1_ (coord tasks/coord-stream-gapless.md): what a `replay_cut` asks of the follower — resume from its `next`, at once for a
 *  cap or a hole (no attempt counted: each pass moves forward), after the usual wait and with an attempt counted for a read error (a
 *  store fault reaches the cap, it never spins). null when the frame is no cut. Pure. */
export function cutResume(ev) {
  if (ev?.event !== 'replay_cut') return null;
  const c = ev.data?.replay_cut; const next = typeof c?.next === 'number' ? c.next : null;
  if (next === null) return null;
  return { next, at_once: c.why === 'cap' || c.why === 'hole', why: c.why ?? null };
}
/** the resume point (the last seq handled; the next request asks from it + 1): the last move; with only folds (--commitment
 * folded/pushed, where the server replays its batches) the last fold. No rewind: below folded the server replays stored moves only,
 * never a batch marker (coordpipe grpc.rs Lazy over CF_EVENTS), so a rewind would buy duplicates and no marker. */
export function resumePoint(lastMove, lastFold, foldsCommitment = false) {
  // at folded/pushed the server replays its batches from from_seq (grpc.rs open, Folded): a batch's leaves and its marker share
  // the seq last_seq, so the resume asks FROM the last fold (inclusive; what comes again is deduped). Below folded it replays
  // stored moves only, so the cursor is the last move — a marker seen there moves nothing.
  if (foldsCommitment) return lastFold === null ? lastMove : lastFold - 1;
  return lastMove;
}

/** The pipe stream's path for a resume point. `last` the last seq handled (the next request asks from it + 1). With no cursor and no
 *  --from-seq: live_only below folded (never a replay of the whole store from 0; folded/pushed connect as before). Below folded it
 *  asks gapless=1 (_GAPLESS_v1_: the pipe's heartbeat and replay cuts; moves only). Pure. */
export function pipeQuery(last, { fromSeq, commitment, foldsCommitment = false } = {}) {
  const q = new URLSearchParams();
  const from = last !== null ? last + 1 : fromSeq !== undefined && fromSeq !== true ? Number(fromSeq) : null;
  if (from !== null && Number.isFinite(from)) q.set('from_seq', String(from));
  else if (!foldsCommitment) q.set('live_only', '1');
  if (typeof commitment === 'string') q.set('commitment', commitment);
  if (!foldsCommitment) q.set('gapless', '1');
  return `/v1/pipe/stream${q.size ? `?${q}` : ''}`;
}

/** a signal that aborts on `stop` or after `ms`, and a done() that removes its listener from `stop` (no AbortSignal.any: Node 20.0-20.2
 * lack it, and a listener per call on a long-lived signal would pile up) */
export function stopOrTimeout(stop, ms) {
  const ac = new AbortController();
  const onStop = () => ac.abort();
  if (stop.aborted) ac.abort(); else stop.addEventListener('abort', onStop, { once: true });
  const t = setTimeout(() => ac.abort(), ms);
  return { signal: ac.signal, done: () => { clearTimeout(t); stop.removeEventListener('abort', onStop); } };
}

/** the parts of a lane frame the relay restamps when a new session re-seeds its snapshot: ts = now, addr T:<now>, kind
 * new/changed/moved → seed, and any *_age_seconds (the flow lane's harvest age) — not what the frame says */
const LANE_VOLATILE = new Set(['ts', 'addr', 'kind']);
const laneBody = (d) => (d && typeof d === 'object' ? JSON.stringify(d, (k, v) => (LANE_VOLATILE.has(k) || /_age_seconds$/.test(k) ? undefined : v)) : String(d));

/** a lane frame's ENTITY (the thing whose state it reports): its id, seller or address; a lane with one entity (flow, root) is
 * the lane itself. Not the relay's frame id: that encodes the state (flow:<count>:…, pool:<seller>:<sig length>) */
export function laneIdentity(ev) {
  const d = ev?.data && typeof ev.data === 'object' ? ev.data : {};
  return `${ev.event}|${d.id ?? d.seller ?? d.address ?? ''}`;
}
/** the body of a lane frame without the fields the relay restamps (the state it reports) */
export const laneState = (ev) => laneBody(ev.data);

/** the dedupe key of one event: a move by (seq, event, id, commitment); a fold (batch, leaf) by its whole fold body and commitment —
 * coordpipe publishes one batch sealed, attested and pushed under the same seq and number (fold.rs), and a sent leaf and its
 * folded leaf share a seq: each is its own event —; a lane frame (no seq) by its whole body, so a job's next state is a new frame */
export function dedupeKey(ev, seq) {
  const d = ev?.data && typeof ev.data === 'object' ? ev.data : {};
  if (seq !== null && FOLD_EVENTS.has(ev.event)) {
    // a fold by what identifies it — its batch number and its stage (sealed < attested < pushed; a pushed batch is final whatever
    // its attested word: the live and the replayed copy of one pushed batch disagree on it, fold.rs mark vs batch_ref), and for a
    // leaf the move it folds — never the whole proof path
    const b = d.batch ?? {}; const l = d.leaf ?? {};
    const stage = b.pushed ? 'pushed' : b.attested ? 'attested' : 'sealed';
    return `${seq}|${ev.event}|${b.batch ?? l.batch ?? ''}|${ev.event === 'batch' ? stage : ''}|${l.id ?? l.seq ?? l.leaf_seq ?? ''}`;
  }
  if (seq !== null) return `${seq}|${ev.event}|${idOf(ev)}|${d.commitment ?? ''}`;
  return null; // a lane frame has no seq: follow() applies the seed rule (laneIdentity, laneState)
}

/** a bounded set of recent keys (Firedancer tcache: dedupe over the last `n`, oldest forgotten first) */
export function recentKeys(n = DEDUPE_WINDOW) {
  const ring = new Array(n); const set = new Set(); let i = 0;
  return {
    has: (k) => set.has(k),
    add(k) { if (set.has(k)) return; const old = ring[i]; if (old !== undefined) set.delete(old); ring[i] = k; set.add(k); i = (i + 1) % n; },
    get size() { return set.size; },
  };
}
// _ONE_STREAM_v1_: every lane GET /v1/stream serves (the relay's coordination-stream LANES), so --all shows the whole one stream
export const LANES = ['job', 'action', 'flow', 'root', 'jev', 'pool', 'quota', 'work', 'run'];
export const HEADERS_EVERY_MS = 10_000;
export const FLAGS = ['chain', 'venue', 'kind', 'protocol', 'actor', 'from-seq', 'from_seq', 'for', 'limit', 'lanes', 'kinds', 'venues', 'chains', 'order_keys', 'commitment', 'headers', 'seal-key-file', 'order'];

const list = (v) => (typeof v === 'string' && v ? v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) : []);

/** Server-sent events → { event, id, data } (data parsed when it is JSON). */
async function* sse(body, signal) {
  const reader = body.getReader(); const td = new TextDecoder(); let buf = '';
  // an abort (the caller, or the idle watchdog) ends a pending read even on a body that does not error by itself
  const onAbort = () => { reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read(); if (done) return;
      buf += td.decode(value, { stream: true }).replace(/\r\n/g, '\n'); let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const lines = block.split('\n');
        const event = lines.find((l) => l.startsWith('event:'))?.slice(6).trim() ?? 'message';
        const id = lines.find((l) => l.startsWith('id:'))?.slice(3).trim();
        const data = lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
        if (!data) continue;
        let parsed; try { parsed = JSON.parse(data); } catch { parsed = data; }
        yield { event, ...(id ? { id } : {}), data: parsed };
      }
    }
  } finally { signal?.removeEventListener('abort', onAbort); reader.cancel().catch(() => {}); try { reader.releaseLock(); } catch { /* aborted */ } }
}

// the abort listener goes when the timer fires: a long run (--headers every 10 s, the reconnect waits) piles none up on one signal
const sleep = (ms, signal) => new Promise((res) => {
  if (signal?.aborted) { res(); return; } // already stopped: no wait
  const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); res(); };
  const t = setTimeout(done, ms); signal?.addEventListener('abort', done, { once: true });
});

/**
 * Follow one SSE source with the reconnect rule. `pathOf(lastSeq)` builds the path (the pipe resumes from_seq; the coord stream has
 * no seq). Calls on.event / on.state; returns { code, reason } when it ends (abort, refusal, or the attempts run out).
 */
export async function follow({ fetchImpl, base, path: pathOf, key, signal, on, wait = RECONNECT_MS, cap = RECONNECT_CAP, foldsCommitment = false, idle = IDLE_MS, alive = HEARTBEAT_ALIVE_MS }) {
  // the reconnect rule is the canonical one (coord register/wiring.json stream-reconnect: the SDK's StreamApi.pipe and the resale
  // runtime's stream client share it): a FIXED wait, the cap, reset on progress, resume from the cursor + 1.
  // What this CLI adds is only WHAT it keeps: a bounded dedupe ring instead of "drop a seq below the last" (which dropped batch markers
  // and folded leaves: they carry an older move's seq), the cursor taken from moves (or folds at folded/pushed), and a lane frame
  // dropped only when it repeats its entity's latest state.
  let lastMove = null; let lastFold = null; let attempts = 0; const seen = recentKeys();
  const laneLast = new Map();
  for (;;) {
    let cut = null; let beat = false; let lagged = false; const opened = Date.now();
    const askedFrom = (() => { const r0 = resumePoint(lastMove, lastFold, foldsCommitment); return r0 === null ? null : r0 + 1; })();
    if (signal.aborted) return { code: 0, reason: 'stopped' };
    let r;
    // the idle watchdog: one controller per session, armed before the fetch (a hanging connect too) and again at every event; the
    // session it cuts follows the rule a close follows (with content: at once, uncounted; with nothing: counted, after the wait)
    const sc = new AbortController(); const onStop = () => sc.abort(); signal.addEventListener('abort', onStop, { once: true });
    let idleT; const arm = () => { clearTimeout(idleT); idleT = setTimeout(() => sc.abort(), idle); };
    const close = () => { clearTimeout(idleT); signal.removeEventListener('abort', onStop); };
    arm();
    // the first heartbeat is the start only of a live_only session (no cursor, no --from-seq): with a starting point the pipe replays
    // from it, and taking the head there would skip that replay
    const path = pathOf(resumePoint(lastMove, lastFold, foldsCommitment)); const askedLive = /[?&]live_only=1(&|$)/.test(path);
    try { r = await fetchImpl(base + path, { headers: { accept: 'text/event-stream', ...(key ? { 'x-api-key': key } : {}) }, signal: sc.signal }); }
    catch (e) { close(); if (signal.aborted) return { code: 0, reason: 'stopped' }; r = { ok: false, status: 0, error: e?.message ?? String(e) }; }
    if (r.ok && r.body) {
      on.state('live', r.headers?.get?.('x-taifoon-viewer') ?? (key ? 'key' : 'public'));
      let progressed = false;
      try {
        for await (const ev of sse(r.body, sc.signal)) {
          arm();
          // _GAPLESS_v1_: a cut moves the cursor to just before its `next` (the server then ends the session); a cut that does not move
          // past what was asked is a read error (waited and counted, never a hot loop)
          const c = foldsCommitment ? null : cutResume(ev); // folded/pushed ask no gapless: a cut there is no cursor of theirs
          if (c) {
            const k = askedFrom !== null && c.next <= askedFrom ? { ...c, at_once: false } : c;
            if (!cut || cut.at_once) cut = k; // a read error once seen in a session is never undone by a later cut
            if (!foldsCommitment) lastMove = Math.max(lastMove ?? -1, c.next - 1); // never back
            if (c.why === 'hole') on.notice?.(`the store has no events ${ev.data.replay_cut.from}..${ev.data.replay_cut.end}; resuming from ${c.next}`);
            continue;
          }
          // a heartbeat is no content; with no cursor yet, the first one's newest_seq is where this follower starts (a start point,
          // never a gap check), so a reconnect before any move resumes instead of asking live_only again
          if (ev.event === 'heartbeat') {
            beat = true;
            const head = Array.isArray(ev.data?.heartbeat) ? ev.data.heartbeat[1] : null;
            if (lastMove === null && askedLive && !foldsCommitment && typeof head === 'number') lastMove = head;
            continue;
          }
          // a pipe lag (the subscriber's buffer overflowed: data.lag.behind) closes the session and resumes from the cursor, so the store
          // replays what was dropped (the lanes relay's own lag frames carry no `behind` and are kept as before)
          if (ev.event === 'lag' && typeof ev.data?.lag?.behind === 'number') { lagged = true; on.event(ev); break; }
          const seq = typeof ev.data?.seq === 'number' ? ev.data.seq : ev.id && /^\d+$/.test(ev.id) ? Number(ev.id) : null;
          if (seq !== null) {
            const k = dedupeKey(ev, seq);
            if (seen.has(k)) continue; // a replay overlap or a repeat: once
            seen.add(k);
            if (MOVE_EVENTS.has(ev.event) && (lastMove === null || seq > lastMove)) lastMove = seq;
            if (FOLD_EVENTS.has(ev.event) && (lastFold === null || seq > lastFold)) lastFold = seq;
          } else if (!NO_CONTENT.has(ev.event)) {
            // the relay re-seeds each new session (kind 'seed'): a seed that repeats its entity's latest state shown is dropped;
            // every live change is shown, a change back to an earlier value too
            const id = laneIdentity(ev); const st = laneState(ev);
            if (ev.data?.kind === 'seed' && laneLast.get(id) === st) continue;
            laneLast.delete(id); laneLast.set(id, st); if (laneLast.size > DEDUPE_WINDOW) laneLast.delete(laneLast.keys().next().value);
          }
          progressed = true; attempts = 0;
          if (on.event(ev) === false) return { code: 0, reason: 'limit' };
        }
      } catch (e) { if (signal.aborted) return { code: 0, reason: 'stopped' }; /* the watchdog's cut is a reconnect, like a close */ } finally { close(); }
      if (signal.aborted) return { code: 0, reason: 'stopped' };
      // the rule of taifoon-sdk src/stream.ts pipe(): an advancing (cap or hole) cut is healthy and a read-error cut never is; otherwise
      // a session with content, or alive on heartbeats only for at least 20 s (a quiet stream never gives up), is healthy. A cap or hole
      // cut, or content then a lag or a clean end, resumes at once; the rest waits, and a lag with nothing delivered counts
      const healthy = cut ? cut.at_once : progressed || (beat && Date.now() - opened >= alive);
      if (healthy) attempts = 0; else attempts++; // the cap counts failures in a row only
      if (attempts >= cap) { on.state('closed'); return { code: 1, reason: `gave up after ${cap} attempts in a row` }; }
      // at once only when the cursor moved: content that leaves it where it was (folds, repeats) would ask the same window again
      const after = resumePoint(lastMove, lastFold, foldsCommitment); const advanced = after !== null && (askedFrom === null || after + 1 > askedFrom);
      if (cut ? cut.at_once : progressed && advanced) { on.state('reconnecting'); continue; }
    } else {
      close();
      const j = r.json ? await r.json().catch(() => null) : null;
      const why = `${r.status || 'network'}${j?.error ? ` ${j.error}` : r.error ? ` ${r.error}` : ''}`;
      if (FINAL.has(r.status)) { on.state('closed'); return { code: 1, reason: `refused: ${why}` }; }  // a 5xx, a 429, a drop: retry
      attempts++;
      on.notice?.(`answered ${why}`);
    }
    if (attempts >= cap) { on.state('closed'); return { code: 1, reason: `gave up after ${cap} attempts in a row` }; }
    on.state('reconnecting');
    await sleep(wait, signal);
  }
}

/** GET /v1/owners (keyless) → the masters map, or null when the layer does not answer (the view then shows no master column). */
export async function loadMasters(ctx) {
  try {
    const r = await (ctx.io.fetch ?? globalThis.fetch)(`${ctx.base}/v1/owners`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    const j = await r.json(); return r.ok && Array.isArray(j?.records) ? mastersOf(j.records) : null;
  } catch { return null; }
}

/** GET /v1/access/key with the key → the entitlement (_ELISION_RULE_v1_); keyless → the public one. */
export async function loadEntitlement(ctx, key) {
  if (!key) return entitlementOf(null);
  try {
    const r = await (ctx.io.fetch ?? globalThis.fetch)(`${ctx.base}/v1/access/key`, { headers: { accept: 'application/json', 'x-api-key': key }, signal: AbortSignal.timeout(8000) });
    const j = await r.json(); return entitlementOf(r.ok ? j : { keys: [{ tier: 'free' }] });
  } catch { return entitlementOf({ keys: [{ tier: 'free' }] }); }
}

/** the sealed-body opener for an entitled viewer with --seal-key-file (the vendored HPKE opener; the key is read once, never printed) */
async function openerOf(ctx, file) {
  if (!file) return null;
  const { readFileSync } = await import('node:fs');
  const sk = readFileSync(file, 'utf8').trim();
  const { openEnvelope, isSealed } = await import('../vendor/resale/runtime/pipe-sealed.mjs');
  const cache = new Map();
  return (ev) => {
    const e = ev?.data?.envelope; if (!e || typeof e.payload !== 'string' || !isSealed(e.payload)) return null;
    if (cache.has(e.id)) return cache.get(e.id);
    cache.set(e.id, 'opening…');
    openEnvelope(e, sk).then((pt) => { const text = new TextDecoder().decode(pt); cache.set(e.id, text); }).catch((err) => cache.set(e.id, `cannot open: ${err?.message ?? err}`));
    return null;
  };
}

/**
 * _AGREEMENT_CHECK_v1_: the envelope's shape on every hit. One rule, the generated checker (coord lang/cue/commerce.cue #Agreement →
 * packages/resale/runtime/coord-lang/agreement.mjs, vendored here byte for byte): an agreement that is there is checked field by field
 * (✗ with the checker's reason); a commerce event without one is flagged (○): an envelope whose kind requires it (KIND_RULES) or a
 * coord-lane event of a commerce lane (COMMERCE_LANES: erc8183, memo_acp, olas, acp, x402, n8n, jev, …). An elided view is checked with
 * its marker fields standing in, so a viewer without the right sees the same verdict. Infrastructure events (leaf, ack, batch, root,
 * quota, headers) are not commerce and get no line. Pure given the module.
 */
export function agreementChecker(m) {
  const viewOk = (a) => (a.ref === m.ELISION_MARKER ? { ...a, ref: 'elided:ref' } : a);
  return (ev) => {
    const d = ev?.data && typeof ev.data === 'object' ? ev.data : {};
    const a = d.envelope?.agreement ?? d.agreement;
    if (a) { const why = m.agreementError(viewOk(a)); return why ? { state: 'invalid', reason: why } : { state: 'ok' }; }
    const kind = d.envelope?.kind;
    // _AGREEMENT_LANE_v1_: the language decides per kind AND lane (rule `lane`: an observe needs one only on a commerce lane; the
    // superroot's and the infrastructure lanes' observations are not sales and get no line)
    if (kind) {
      const lane = d.envelope?.from?.venue;
      if (!m.agreementRequiredFor(kind, lane)) return null;
      const r = m.kindRule(kind);
      return { state: 'missing', reason: r?.agreement === 'lane' ? `the ${lane} lane is commerce (feature ${m.laneFeature(lane)}): its ${kind} envelopes carry envelope.agreement` : `a ${kind} envelope (${r.event}) carries envelope.agreement` };
    }
    const lane = String(d.lane ?? ev?.event ?? '');
    const venue = lane === 'job' ? String(d.venue || 'erc8183') : lane;
    const feature = m.laneFeature(venue);
    return feature ? { state: 'missing', reason: `the ${venue} lane is commerce (feature ${feature}): its events carry the agreement` } : null;
  };
}

/** The command. Exit code 0 on ctrl-c, --for or --limit; 1 when refused or the attempts run out. */
export async function streamLive(ctx, { wait, cap, headersEveryMs = HEADERS_EVERY_MS, windowMs, now } = {}) {
  const f = ctx.f; const out = ctx.out; const env = ctx.env;
  // --order is checked before anything is installed (a refusal leaves no listener or timer behind)
  if (typeof f.order === 'string' && !ORDERS.includes(f.order)) { ctx.err.write(`--order ${f.order}: one of ${ORDERS.join(', ')}\n`); return 2; }
  const tty = !!out.isTTY && !ctx.json && !f.raw;
  const color = f['no-color'] ? false : colorOn(out, env);
  const key = ctx.key();
  const fetchImpl = ctx.io.fetch ?? globalThis.fetch;
  const [masters, entitlement] = await Promise.all([f['no-masters'] ? null : loadMasters(ctx), loadEntitlement(ctx, key)]);
  const opened = entitlement.entitled && typeof f['seal-key-file'] === 'string' ? await openerOf(ctx, f['seal-key-file']) : null;
  // --legs (on by default) the ⚖ line of each commerce agreement; --no-legs hides it. --no-check hides the inline agreement check.
  const agreementMod = await import('../vendor/resale/runtime/coord-lang/agreement.mjs');
  const check = f['no-check'] ? null : agreementChecker(agreementMod);
  // _ONE_STREAM_v1_: --lanes with no value lists every lane (live or idle, last event age) after the window; with a value it still names the coord-stream lanes
  const listLanes = f.lanes === true;
  const tally = laneTally();
  const view = f.raw || listLanes ? null : createStreamView({ out, tty, color, short: !!f.short, wide: !!f.wide, genome: !f['no-genome'], legs: !f['no-legs'], masters, stats: !!f.stats, json: !tty, entitlement, opened, check });
  const F = filtersOf(f);
  const limit = Number(f.limit) || Infinity; const forS = Number(f.for) || (listLanes ? 60 : 0);
  const ac = new AbortController();
  const onSig = () => ac.abort(); process.once('SIGINT', onSig);
  const onResize = () => view?.resize(out.columns); if (tty && typeof out.on === 'function') out.on('resize', onResize);
  const timer = forS ? setTimeout(() => ac.abort(), forS * 1000) : null; timer?.unref?.();
  const tick = view ? setInterval(() => view.tick(), 1000) : null; tick?.unref?.();
  let n = 0; const kinds = new Map();
  const fromSeq = f['from-seq'] ?? f.from_seq;
  const states = new Map();
  // the one place an event reaches the view (after the ordered merge)
  const deliver = (ev, src) => {
    if (n >= limit) return false;
    if (ev.event === 'hello' && src === 'lanes' && !f.raw && tty) return true;
    if (!passes(ev, F)) return true;
    n++; const k = String(ev.data?.envelope?.kind || ev.data?.lane || ev.data?.kind || ev.event); kinds.set(k, (kinds.get(k) ?? 0) + 1);
    tally.add(ev, { live: ev.data?.live !== false });
    if (f.raw) out.write(`  ${ev.event} ${typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data)}\n`);
    else if (view) view.event(ev);
    if (n >= limit) { ac.abort(); return false; }
    return true;
  };
  const lanes = typeof f.lanes === 'string' ? list(f.lanes) : f.all || listLanes ? LANES : [];
  // _STREAM_ORDER_v1_: --order arrival|time|seq (arrival by default)
  // arrival is the default (as before); --order time merges by event time, which assumes the sources' clocks agree within ~1 s
  const orderName = typeof f.order === 'string' ? f.order : 'arrival';
  // a throw from the view in the drain timer would escape follow's try: report it and go on
  const merge = orderer({ order: orderName, windowMs, release: deliver, ...(now ? { now } : {}), onError: (e) => { if (!tty) ctx.err.write(`stream: an event could not be shown: ${e?.message ?? e}\n`); } });
  const drainT = orderName === 'arrival' ? null : setInterval(() => merge.drain(), DRAIN_EVERY_MS); drainT?.unref?.();
  const on = (src) => ({
    event(ev) {
      merge.push(ev, src); // arrival releases at once; time/seq hold the window
      return !ac.signal.aborted;
    },
    state(s, viewer) {
      states.set(src, s);
      const merged = [...states.values()].includes('live') ? 'live' : [...states.values()].includes('reconnecting') ? 'reconnecting' : s;
      view?.state(merged, viewer !== undefined ? `${viewer}${entitlement.entitled ? ' · entitled' : ''}` : undefined);
    },
    notice(msg) { tally.reconnect(); if (!tty) ctx.err.write(`${src}: ${msg}; retrying in ${(wait ?? RECONNECT_MS) / 1000} s\n`); },
  });
  const pipePath = (last) => pipeQuery(last, { fromSeq, commitment: f.commitment, foldsCommitment });
  // coordpipe's Commitment::parse takes 'folded' and 'COMMITMENT_FOLDED' alike
  const foldsCommitment = ['folded', 'pushed'].includes(String(f.commitment ?? '').toLowerCase().replace(/^commitment_/, ''));
  const sources = [follow({ fetchImpl, base: ctx.base, path: pipePath, key, signal: ac.signal, on: on('pipe'), wait, cap, foldsCommitment })];
  if (lanes.length) sources.push(follow({ fetchImpl, base: ctx.base, path: () => `/v1/stream?lanes=${lanes.join(',')}`, key, signal: ac.signal, on: on('lanes'), wait, cap }));
  // --headers: the block headers as collected per chain (GET /v1/root/chains): a row whenever a chain's head moved; --headers=all
  // includes every collected chain, the default only the chains the stream named or --chain asked for
  if (f.headers && view) sources.push((async () => {
    const seenHeads = new Map(); const all = f.headers === 'all';
    while (!ac.signal.aborted) {
      const st = stopOrTimeout(ac.signal, 8000);
      try {
        const r = await fetchImpl(`${ctx.base}/v1/root/chains`, { headers: { accept: 'application/json' }, signal: st.signal });
        const j = await r.json();
        for (const c of j?.chains ?? []) {
          const name = String(c.network_name ?? '').toLowerCase();
          const wanted = all || F.chain.some((x) => x === name || x === String(c.chain_id)) || view.components().some((x) => x.component === `chain:${c.chain_id}`);
          if (!wanted) continue;
          if (seenHeads.get(c.chain_id) === c.latest_block) continue;
          seenHeads.set(c.chain_id, c.latest_block);
          view.header({ chain_id: c.chain_id, network_name: c.network_name, latest_block: c.latest_block, mini_mmr_root: c.mini_mmr_root, last_header_age_secs: c.last_header_age_secs, rate_per_sec: c.rate_per_sec, status: c.status, blocks_in_tree: c.blocks_in_tree });
        }
      } catch { /* the next pass tries again */ } finally { st.done(); }
      await sleep(headersEveryMs, ac.signal);
    }
    return { code: 0, reason: 'stopped' };
  })());
  view?.state('connecting', key ? 'key' : 'public');
  const results = await Promise.all(sources);
  clearInterval(drainT); merge.close(); // what waited in the window is printed, in order, before the view closes
  clearInterval(tick); if (timer) clearTimeout(timer); process.removeListener('SIGINT', onSig); if (tty && typeof out.off === 'function') out.off('resize', onResize);
  view?.close();
  const bad = results.find((r) => r.code);
  if (view && f.masters) {
    const p = streamPalette(!!(tty && color));
    out.write(`\n${mastersTable(view.components(), p).join('\n')}\n`);
    out.write(`${p.dim(`  ○ seat held by the operator, claimable (taifoon owners claim <id> --proof …) · ● claimed · ◆ ours · — no record`)}\n`);
  }
  const snapLanes = tally.snapshot(listLanes || f.all ? knownLanes(LANES, agreementMod.COMMERCE_LANES ?? {}) : []);
  if (listLanes) {
    if (ctx.json || !tty) out.write(`${JSON.stringify({ schema: 'taifoon.stream.lanes.v1', window_s: forS, ...snapLanes })}\n`);
    else out.write(`${lanesTable(snapLanes).join('\n')}\n`);
  }
  if (tty || f.raw) {
    const ks = [...kinds.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ');
    const snap = view?.measures.snapshot();
    ctx.err.write(`${n} event(s)${ks ? `: ${ks}` : ''}${snap ? ` · ${snap.rate60.toFixed(2)}/s over the last minute · GRID ${(snap.grid60 / 1000).toFixed(3)}/s · signed ${Math.round(snap.signed_share * 100)}% · lost ${Math.round(snap.lost_share * 100)}%` : ''}${entitlement.entitled ? '' : ` · viewing as ${entitlement.via}: ids elided — ${entitlement.product.name} (${entitlement.product.buy}) opens them`}${bad ? ` · ${bad.reason}` : ''}\n`);
    if (!listLanes) ctx.err.write(`${footerOf(snapLanes)}\n`);
  } else if (bad) ctx.err.write(`${bad.reason}\n`);
  return bad && n === 0 ? 1 : 0;
}
