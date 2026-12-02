// taifoon door — buy at the layer's own model doors. Two ways to pay, never a key of yours held here:
//   door models [--q …] · door terms <model>                     what is sold and what one request costs (reads, also MCP tools)
//   door call <model> "<prompt>" [--max_tokens n]                paid from your key's balance (the free allowance first)
//   door pay <model> "<prompt>" --from 0x… [--network eip155:N] [--out plan.json]
//                                                                the UNSIGNED x402 payment of that exact request for your own wallet
//   door header --plan plan.json --signature 0x…                 the PAYMENT-SIGNATURE header and the one request you send
// The CLI never signs and never sends a payment: your wallet signs the typed data, you send the request.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { withGeneric } from './index.mjs';
import { answer, flag, needKey, usageOf } from '../act.mjs';
import { acceptsOf, doorPath, paymentHeaderOf, paymentPlanOf, pick } from '../door.mjs';

const requestOf = (model, prompt, ctx) => ({ model, messages: [{ role: 'user', content: prompt }], ...(Number(ctx.f.max_tokens) > 0 ? { max_tokens: Number(ctx.f.max_tokens) } : {}) });
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export default withGeneric('door', {
  summary: 'buy at the layer’s model doors: the models, one request’s terms, a call on your key, or an unsigned x402 payment for your own wallet',
  valued: ['from', 'network', 'max_tokens', 'out', 'plan', 'signature'],
  subs: {
    async call(ctx, rest) {
      const [model, prompt] = rest; if (!model || !prompt) { ctx.fail(usageOf('door.call')); return 2; }
      if (!needKey(ctx, 'a call on your balance')) return 2;
      const r = await ctx.call(doorPath(model), { body: requestOf(model, prompt, ctx), timeoutMs: 120_000 });
      return answer(ctx, r, (j) => `${j.choices?.[0]?.message?.content ?? ''}\n  ${ctx.p.faint ? ctx.p.faint(`${j.model ?? model} · ${j.usage?.total_tokens ?? '—'} tokens`) : ''}`);
    },
    async pay(ctx, rest) {
      const [model, prompt] = rest; const from = flag(ctx, 'from');
      if (!model || !prompt || !from) { ctx.fail(usageOf('door.pay')); return 2; }
      const request = requestOf(model, prompt, ctx);
      // the 402 of this exact request (its price follows its prompt and max_tokens); sent with no key, so nothing is debited
      const r = await ctx.call(doorPath(model), { body: request, key: false });
      const accepts = acceptsOf(r.json);
      if (r.status !== 402 || !accepts.length) { ctx.fail(r.json?.error ?? r.error ?? `answered ${r.status ?? 'nothing'}`, { status: r.status, body: r.json }); return 1; }
      const accepted = pick(accepts, flag(ctx, 'network'));
      if (!accepted) { ctx.fail(`the door takes ${accepts.map((a) => a.network).join(', ')}`); return 2; }
      const plan = paymentPlanOf({ model, resource: r.json?.x402?.resource, request, accepted, from, nowS: Math.floor(ctx.now() / 1000), nonce: `0x${randomBytes(32).toString('hex')}` });
      if (!plan.ok) { ctx.fail(plan.code); return 2; }
      const out = flag(ctx, 'out');
      if (out) writeFileSync(out, JSON.stringify(plan, null, 2) + '\n');
      if (ctx.json || !out) { ctx.out.write(JSON.stringify(plan, null, ctx.json ? 0 : 2) + '\n'); if (ctx.json) return 0; }
      ctx.out.write(`  ✓ ${plan.typed_data.message.value} units of ${accepted.extra?.name ?? accepted.asset} on ${plan.network} to ${accepted.payTo}, unsigned${out ? ` · ${out}` : ''}\n`);
      ctx.out.write(`  next: sign typed_data with eth_signTypedData_v4 in your wallet, then taifoon door header --plan ${out ?? '<plan.json>'} --signature 0x…\n`);
      return 0;
    },
    async header(ctx) {
      const file = flag(ctx, 'plan'); const signature = flag(ctx, 'signature');
      if (!file || !signature) { ctx.fail(usageOf('door.header')); return 2; }
      let plan; try { plan = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { ctx.fail(`${file}: ${e?.message ?? e}`); return 2; }
      const h = paymentHeaderOf(plan, signature);
      if (!h.ok) { ctx.fail(h.code); return 2; }
      const url = plan.resource?.url ?? `${ctx.base}${doorPath(plan.model)}`;
      const curl = `curl -sS -X POST ${shq(url)} -H 'content-type: application/json' -H ${shq(`PAYMENT-SIGNATURE: ${h.header}`)} -d ${shq(JSON.stringify(plan.request))}`;
      if (ctx.json) { ctx.out.write(JSON.stringify({ ok: true, header: h.header, url, body: plan.request, curl }) + '\n'); return 0; }
      ctx.out.write(`${curl}\n`);
      return 0;
    },
  },
});
