// taifoon vault status — what pays for your use today (_JOIN_SETTLE_v1_, src/settle-flow.mjs vaultStatus, the same as the MCP tool
// vault_status): your key's balance, its energy used in GRID, its credited payments. The tenant vault itself (an HD-derived address
// per tenant, or your own keys) is in review; vault create / attach / withdraw come with it.
import { kv, rule } from '../brand.mjs';
import { vaultStatus } from '../settle-flow.mjs';

export default {
  name: 'vault',
  summary: 'what pays for your use: the key\'s balance, its energy used in GRID, its credited payments (the tenant vault is in review)',
  usage: [['vault status [--window 1d|7d|30d|month]', 'GET /v1/access/key + /v1/access/usage + /v1/access/receipts in one screen']],
  valued: ['window'],
  async run(ctx, rest) {
    if (rest[0] !== 'status') { ctx.fail('usage: taifoon vault status · taifoon help vault'); return 2; }
    if (!ctx.key()) { ctx.fail('vault status reads with your key · taifoon login --free gets one, with no payment'); return 2; }
    const out = await vaultStatus({ window: ctx.f.window }, { get: ctx.get });
    if (ctx.json) { ctx.emit(out); return out.ok ? 0 : 1; }
    if (!out.ok) { ctx.fail(out.error ?? 'the key\'s standing did not answer'); return 1; }
    ctx.line(rule(ctx.p, 'what pays for your use'));
    const b = out.balance ?? {};
    ctx.line(kv(ctx.p, [
      ['payer', `key ${out.payer.prefix ?? '—'}… (${out.payer.tier ?? '—'})`],
      ['balance', b.unread ? 'not read' : `${b.usdc ?? '0'} dollars (${b.grid ?? '0'} GRID)`],
      ['plan', out.plan ? `${out.plan.name}, ${out.plan.days_left} days left` : 'none'],
      ['energy', `${out.energy.window}: ${Object.entries(out.energy).filter(([k, v]) => k !== 'window' && k !== 'families' && typeof v !== 'object').map(([k, v]) => `${k} ${v}`).join(' · ') || 'no metered use'}`],
      ['credited', `${out.credited.length} payment${out.credited.length === 1 ? '' : 's'} on record`],
      ['vault', out.vault.why],
    ]));
    ctx.line(`  top up: ${out.top_up}`);
    return 0;
  },
};
