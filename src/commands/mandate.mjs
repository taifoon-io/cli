// taifoon mandate — a spend mandate for one agent key (_MANDATE_v1_). show, receipts and pay are the generic runner's (their ops are
// coord's, src/mandate.mjs); create and revoke are here:
//   mandate create --bind <key prefix> --amount_units N --purchases N --expires_at <UTC Z> --funding allowance|card-balance
//                  [--rails a,b] [--wallet 0x… --chain N [--tenant acct_…]] [--out plan.json]
//                  the body the signed-in owner sends, and for an allowance the UNSIGNED grant the buyer's wallet signs
//   mandate create --plan plan.json [--signature 0x…]    the body with the wallet's grant folded in, and the one call to send it
//   mandate revoke <id>                                  every purchase after it is refused (your key: the owner's or the bound key)
// Nothing here signs, sends a payment or holds a wallet key.
import { writeFileSync, readFileSync } from 'node:fs';
import { withGeneric } from './index.mjs';
import { answer, flag, listFlag, needKey, usageOf } from '../act.mjs';
import { MANDATE, createBodyOf, createPlanOf, httpOf, newId } from '../mandate.mjs';

const int = (v) => (typeof v === 'string' && /^[0-9]+$/.test(v) ? Number(v) : NaN);

/** the tenant the grant names: --tenant, else the key's own (GET /v1/tenant/me) */
async function tenantOf(ctx) {
  const t = flag(ctx, 'tenant'); if (t) return t;
  if (!ctx.key()) return null;
  const r = await ctx.get('/v1/tenant/me', { quiet: true });
  return r.ok ? r.json?.tenant?.id ?? null : null;
}

/** the call that sends a create body from the owner's signed-in tab on the site (create takes the owner's session, never a key) */
const sendLine = (body) => { const { method, path } = httpOf('create'); return `fetch('${path}', { method: '${method}', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.json())`; };

async function create(ctx) {
  const planFile = flag(ctx, 'plan');
  if (planFile) {
    let plan; try { plan = JSON.parse(readFileSync(planFile, 'utf8')); } catch (e) { ctx.fail(`${planFile}: ${e?.message ?? e}`); return 2; }
    const b = createBodyOf(plan, flag(ctx, 'signature'));
    if (!b.ok) { ctx.fail(b.code); return 2; }
    if (ctx.json) { ctx.out.write(JSON.stringify({ ok: true, op: MANDATE.ops.create, who: MANDATE.who.create, body: b.body, send: sendLine(b.body) }) + '\n'); return 0; }
    ctx.out.write(`${sendLine(b.body)}\n`);
    return 0;
  }
  const funding = flag(ctx, 'funding');
  const allowance = funding === 'allowance';
  const tenant = allowance ? await tenantOf(ctx) : null;
  const o = { key: flag(ctx, 'bind'), amount_units: int(flag(ctx, 'amount_units')), purchases: int(flag(ctx, 'purchases')), expires_at: flag(ctx, 'expires_at'), funding,
    rails: listFlag(ctx, 'rails') ?? undefined, wallet: flag(ctx, 'wallet'), chain: int(flag(ctx, 'chain')), tenant };
  const r = createPlanOf(o, { now: ctx.now(), id: newId() });
  if (!r.ok) { ctx.fail(`${r.code}: ${r.field}`, { body: { ...r, usage: usageOf('mandate.create'), funding: MANDATE.funding, chains: MANDATE.grant.chains } }); return 2; }
  const out = flag(ctx, 'out');
  if (out) writeFileSync(out, JSON.stringify(r.plan, null, 2) + '\n');
  if (ctx.json || !out) { ctx.out.write(JSON.stringify(r.plan, null, ctx.json ? 0 : 2) + '\n'); if (ctx.json) return 0; }
  const next = r.plan.typed_data ? `sign typed_data with eth_signTypedData_v4 in ${r.plan.signer}, then taifoon mandate create --plan ${out ?? '<plan.json>'} --signature 0x…`
    : `taifoon mandate create --plan ${out ?? '<plan.json>'}`;
  ctx.out.write(`  ✓ ${r.plan.body.id} · ${r.plan.body.amount_units} units · ${r.plan.body.purchases} purchases · until ${r.plan.body.expires_at} · ${r.plan.body.rails.join(', ')}, unsigned${out ? ` · ${out}` : ''}\n`);
  ctx.out.write(`  next: ${next}\n`);
  return 0;
}

async function revoke(ctx, rest) {
  const [id] = rest; if (!id) { ctx.fail(usageOf('mandate.revoke')); return 2; }
  if (!needKey(ctx, 'a revoke')) return 2;
  const { method, path } = httpOf('revoke');
  const r = await ctx.call(path.replace(':id', encodeURIComponent(id)), { method, body: {} });
  return answer(ctx, r, (j) => `${j.mandate?.id ?? id} revoked${j.already ? ' (already)' : ''} · ${(j.holds ?? []).length} plan(s) still payable until their valid_before${j.withdraw ? ' · withdraw: the unsigned approve to zero for your wallet (--json)' : ''}`);
}

export default withGeneric('mandate', {
  summary: 'a spend mandate for one agent key: prepare it for the signed-in owner, read what is left, pay a 402 inside it, its receipts, revoke it',
  valued: ['bind', 'amount_units', 'purchases', 'expires_at', 'funding', 'rails', 'wallet', 'chain', 'tenant', 'out', 'plan', 'signature'],
  subs: { create, revoke },
});
