// taifoon waende <liste | pruefe <alle|wall> [--quelle fake|labor|aufnahme] | fluss "<input>" --flaeche <surface> | vergleich ["<input>"…]
// | ohne-<alias>> [--json] — the wall checks of a web checkout (_MODULE_WAENDE_v1_): the ports of the Studio and coordination code,
// each real adapter and its in-memory fake against one conformance kit, the same request through every surface, every surface without
// the model. This command is the one dispatcher entry: it runs `scripts/waende.mjs` of the checkout, which generates every subcommand
// from the wall declarations (src/lib/waende/*.ts), so a new wall needs no change here. Nothing reaches the network: the checks run in
// memory. The checkout is --repo <dir>, else TAIFOON_WEB, else the current directory. Exit codes are the
// kit's: 0 good · 1 finding · 2 bad call · 3 not run (here also: no checkout found). Operator tooling, so hidden from member help.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ENTRY = join('scripts', 'waende.mjs');
const GLOBAL = new Set(['layer', 'key', 'profile', 'repo', 'no-color', 'fresh', 'yes']);

/** the web checkout that carries the walls: --repo, TAIFOON_WEB, the current directory; null when none does */
export function webCheckout(f = {}, env = process.env, cwd = process.cwd()) {
  const tries = [typeof f.repo === 'string' ? f.repo : null, env.TAIFOON_WEB || null, cwd].filter(Boolean);
  for (const d of tries) if (existsSync(join(d, ENTRY))) return resolve(d);
  return null;
}

/** the argv the checkout's runner gets: the positionals, then every flag but this CLI's own. Pure. */
export function forwardArgs(rest, f = {}) {
  const out = [...rest];
  for (const [k, v] of Object.entries(f)) { if (GLOBAL.has(k)) continue; out.push(`--${k}`); if (v !== true) out.push(String(v)); }
  return out;
}

export default {
  name: 'waende',
  admin: true,
  summary: 'the wall checks of a web checkout: ports, fakes and real adapters against one kit, one request on every surface, no model',
  usage: [
    ['waende liste', 'every wall: its operations, adapters and cases'],
    ['waende pruefe <alle|wall> [--quelle fake|labor|aufnahme]', 'a wall\'s fake (fake) or real adapter (labor) against its cases and invariants; aufnahme: recordings (not built: not run)'],
    ['waende fluss "<input>" --flaeche <surface>', 'one input through one surface, wall by wall, to its next step'],
    ['waende vergleich ["<input>"…]', 'the same input through every surface: same op, body, move and plan (pinned divergences named)'],
    ['waende ohne-modell', 'every surface without the optional model wall: no dead end'],
  ],
  valued: ['quelle', 'flaeche', 'satz', 'repo'],
  async run(ctx, rest) {
    const dir = webCheckout(ctx.f, ctx.env);
    if (!dir) { ctx.fail(`not run: no web checkout with ${ENTRY} (pass --repo <dir> or set TAIFOON_WEB)`); return 3; }
    const r = spawnSync(process.execPath, [join(dir, ENTRY), ...forwardArgs(rest, ctx.f)], { cwd: dir, stdio: ctx.io?.stdio ?? 'inherit', env: ctx.env, timeout: 10 * 60_000 });
    if (r.error) { ctx.fail(`not run: ${r.error.message}`); return 3; }
    return r.status ?? 3;
  },
};
