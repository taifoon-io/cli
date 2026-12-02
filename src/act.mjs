// The small shared steps of a hand-written act verb: read a JSON body from --file, require the key, print the layer's answer, and
// name the usage of a row from the capability table (the table is the one place a verb's arguments and flags are written).
import { readFileSync } from 'node:fs';
import { CAPABILITIES } from './capabilities.mjs';

/** the JSON of --file: null when no file was named, undefined (after a failure line) when it could not be read */
export const fileBody = (ctx) => {
  if (typeof ctx.f.file !== 'string') return null;
  try { return JSON.parse(readFileSync(ctx.f.file, 'utf8')); } catch (e) { ctx.fail(`${ctx.f.file} could not be read as JSON: ${e?.message ?? e}`); return undefined; }
};

/** true when this run has a key; otherwise one failure line naming the free key */
export const needKey = (ctx, what) => { if (ctx.key()) return true; ctx.fail(`${what} is done with your key: taifoon login --free gets one, with no payment`); return false; };

/** the layer's answer: --json as answered, else one ✓ line or the refusal with what to run next */
export const answer = (ctx, r, okLine) => {
  if (ctx.json) { ctx.out.write(JSON.stringify(r.json ?? { ok: false, error: r.error }) + '\n'); return r.ok ? 0 : 1; }
  if (!r.ok) { ctx.fail(r.json?.error ?? r.error ?? `answered ${r.status ?? 'nothing'}`, { status: r.status, body: r.json }); return 1; }
  ctx.out.write(`  ${ctx.p.ok ? ctx.p.ok('✓') : '✓'} ${okLine(r.json ?? {})}\n`); return 0;
};

/** `usage: taifoon <cli> <args> [--flags]` of one row, from the table */
export function usageOf(id) {
  const row = CAPABILITIES.find((r) => r.id === id);
  if (!row) return `usage: taifoon help`;
  const args = (row.args ?? []).map((a) => ` <${a.replace(/\?$/, '')}>`).join('');
  const flags = row.query?.length ? ` [--${row.query.join(' | --')}]` : '';
  return `usage: taifoon ${row.cli}${args}${flags}`;
}

/** a flag as a string, trimmed; null when absent or bare */
export const flag = (ctx, name) => (typeof ctx.f[name] === 'string' && ctx.f[name].trim() ? ctx.f[name].trim() : null);
/** a comma list flag as an array; null when absent */
export const listFlag = (ctx, name) => { const v = flag(ctx, name); return v ? v.split(',').map((x) => x.trim()).filter(Boolean) : null; };
