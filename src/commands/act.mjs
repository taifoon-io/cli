// taifoon act <plan.json> — the hand-off of an unsigned plan: checks { to, data, value, chainId } and prints the command of the
// signer you named (signer.command / TAIFOON_SIGNER) that a human runs with a live session, or, with none named, the checked plan
// for your own wallet (src/handoff.mjs; the MCP tool act_handoff is the same function). Signs nothing, runs nothing.
import { readFileSync } from 'node:fs';
import { handoff } from '../handoff.mjs';
import { SIGNER_ENV } from '../config.mjs';

export default {
  name: 'act',
  summary: 'hand an unsigned plan to your signer: prints the command a human runs with a session; never signs',
  usage: [['act <plan.json | -> [--project <signer project>]', 'check the plan and print your signer\'s send line, or the plan for your own wallet (nothing is run)']],
  valued: ['project'],
  async run(ctx, rest) {
    const { p } = ctx;
    if (rest.length !== 1) { ctx.fail('usage: taifoon act <plan.json | ->'); return 2; }
    let raw;
    try { raw = rest[0] === '-' ? readFileSync(0, 'utf8') : readFileSync(rest[0], 'utf8'); } catch (e) { ctx.fail(`cannot read ${rest[0]}: ${e.message}`); return 2; }
    const out = await handoff({ plan: raw, project: ctx.f.project }, { signer: ctx.signer });
    if (ctx.json) { ctx.emit(out); return out.ok ? 0 : 2; }
    if (!out.ok) { ctx.fail(out.error); return 2; }
    ctx.line(`  ${p.faint(`chain ${out.chainId} · to ${out.to} · ${out.data_bytes} bytes of calldata · value ${out.value}`)}`);
    if (!out.signer) {
      ctx.line(JSON.stringify(out.plan, null, 1));
      ctx.line(`  ${p.faint(`unsigned: sign it in your own wallet, or name a signer (signer.command in config.json, or ${SIGNER_ENV})`)}`);
      return 0;
    }
    for (const l of out.command) ctx.line(`    ${p.faint('$')} ${l}`);
    ctx.line(`  ${p.faint(out.note)}`);
    return 0;
  },
};
