// taifoon chain — the ecosystem libraries (src/chains) in the terminal, one network of coord's chain table at a time. Every network's
// verb is the same command: `taifoon avalanche quote` runs `taifoon chain quote avalanche` (main.mjs). The CLI never holds a key:
// pay prints the unsigned payment, the builder's wallet signs it, header folds the signature into the PAYMENT-SIGNATURE header.
import { readFileSync, writeFileSync } from 'node:fs';
import { needKey, usageOf, flag, listFlag } from '../act.mjs';
import { networkOf, pay, header, list, PLAN_SCHEMA } from '../chains/index.mjs';
import { readTerms } from '../chains/terms.mjs';
import { proveBlock } from '../chains/proof.mjs';
import { line, reasonText } from '../chains/text.mjs';

const short = (a) => (typeof a === 'string' && a.length > 14 ? `${a.slice(0, 8)}…${a.slice(-4)}` : a);
const depsOf = (ctx) => ({ get: (p, o) => ctx.get(p, { ...o, key: false, quiet: true }), fetch: ctx.io.fetch ?? globalThis.fetch, now: ctx.now, base: ctx.base });
const refuse = (ctx, r) => { if (ctx.json) ctx.emit(r); else ctx.fail(reasonText(r)); return r.reason === 'unknown_network' || r.reason === 'from_required' || r.reason === 'agent_required' ? 2 : 1; };
const input = (ctx) => { const v = flag(ctx, 'input'); if (!v) return undefined; try { return JSON.parse(v); } catch { return v; } };

function network(ctx, word, id) {
  const n = networkOf(word);
  if (!word) { ctx.fail(usageOf(id)); return null; }
  if (!n) { refuse(ctx, { reason: 'unknown_network', network: word }); return null; }
  return n;
}

const subs = {
  async quote(ctx, [word, wall]) {
    const n = network(ctx, word, 'chain.quote'); if (!n) return 2;
    const t = await readTerms({ network: n, wall: wall ?? flag(ctx, 'wall') }, depsOf(ctx));
    if (!t.ok) return refuse(ctx, t);
    if (ctx.json) { ctx.emit(t); return 0; }
    ctx.line(`  ${ctx.p.ink(line('quote_head', t))}`);
    for (const a of t.accepts) ctx.line(`  ${ctx.p.live('✓')} ${line(a.token ? 'quote_accept' : 'quote_accept_asset', { ...a, asset: short(a.asset), pay_to: short(a.pay_to) })}`);
    for (const f of t.facilitators) ctx.line(`    ${ctx.p.faint(line('quote_facilitator', f))}`);
    ctx.line(`  ${ctx.p.you(line('quote_next', { verb: n.verb, wall: t.wall }))}`);
    return 0;
  },
  async pay(ctx, [word]) {
    const n = network(ctx, word, 'chain.pay'); if (!n) return 2;
    const from = flag(ctx, 'from');
    if (!from) return refuse(ctx, { reason: 'from_required' });
    const plan = await pay(n, { wall: flag(ctx, 'wall'), from, input: input(ctx), scheme: flag(ctx, 'scheme'), facilitator: flag(ctx, 'facilitator'), rpc: flag(ctx, 'rpc') }, depsOf(ctx));
    if (!plan.ok) return refuse(ctx, plan);
    const out = flag(ctx, 'out');
    if (out) writeFileSync(out, JSON.stringify(plan, null, 2) + '\n');
    if (ctx.json || !out) { ctx.out.write(JSON.stringify(plan, null, ctx.json ? 0 : 2) + '\n'); if (ctx.json) return 0; }
    ctx.line(`  ${ctx.p.live('✓')} ${line('pay_done', plan)}${out ? ` · ${line('pay_saved', { file: out })}` : ''}`);
    const next = line('pay_next', { file: out || '<plan.json>' });
    ctx.line(`  ${ctx.p.you(next)}`);
    return 0;
  },
  async header(ctx) {
    const file = flag(ctx, 'plan'); const signedRaw = flag(ctx, 'signed');
    if (!file || !signedRaw) { ctx.fail(usageOf('chain.header')); return 2; }
    let plan; try { plan = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { return refuse(ctx, { reason: 'bad_plan', error: e?.message }); }
    if (plan?.schema !== PLAN_SCHEMA) return refuse(ctx, { reason: 'bad_plan' });
    let signed; try { signed = /^[[{]/.test(signedRaw) ? JSON.parse(signedRaw) : signedRaw.startsWith('@') ? JSON.parse(readFileSync(signedRaw.slice(1), 'utf8')) : signedRaw; }
    catch (e) { return refuse(ctx, { reason: plan.scheme === 'exact' ? 'bad_signature' : 'bad_user_operation', error: e?.message }); }
    const h = header(plan, signed);
    if (!h.ok) return refuse(ctx, h);
    const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
    const curl = `curl -sS -X POST ${q(h.request.url)} -H 'content-type: application/json' -H ${q(`PAYMENT-SIGNATURE: ${h.header}`)} -d ${q(JSON.stringify(h.request.body))}`;
    if (ctx.json) { ctx.emit({ ok: true, header: h.header, request: h.request, curl }); return 0; }
    ctx.out.write(`${curl}\n`);
    return 0;
  },
  async prove(ctx, [word, block]) {
    const n = network(ctx, word, 'chain.prove'); if (!n) return 2;
    const r = await proveBlock({ network: n, block, rpc: flag(ctx, 'rpc') }, depsOf(ctx));
    if (ctx.json) { ctx.emit(r); return r.ok ? 0 : 1; }
    if (r.state === 'matches') ctx.line(`  ${ctx.p.live('✓')} ${line('proof_matches', r)}`);
    else if (r.state === 'differs') ctx.line(`  ${ctx.p.miss('✗')} ${line('proof_differs', r)}`);
    else ctx.fail(reasonText({ ...r, reason: r.state }));
    return r.ok ? 0 : r.state === 'bad_block' ? 2 : 1;
  },
  async list(ctx, [word, agent]) {
    const n = network(ctx, word, 'chain.list'); if (!n) return 2;
    if (!agent && !flag(ctx, 'card')) return refuse(ctx, { reason: 'agent_required', network: n.caip2 });
    if (!needKey(ctx, 'listing')) return 2;
    const r = await list(n, { agent: agent ?? null, card: flag(ctx, 'card'), markets: listFlag(ctx, 'markets') }, { post: (p, b) => ctx.post(p, b, { timeoutMs: 60_000 }) });
    if (!r.ok && r.reason) return refuse(ctx, r);
    if (ctx.json) { ctx.emit(r); return r.ok ? 0 : 1; }
    for (const s of r.steps) ctx.line(`  ${s.ok ? ctx.p.live('✓') : ctx.p.miss('✗')} ${line('list_step', s)}${s.ok ? '' : ` ${ctx.p.faint(s.answer?.error ?? '')}`}`);
    if (r.steps.some((s) => s.step === 'list' && s.ok)) ctx.line(`  ${ctx.p.you(line('list_next', r))}`);
    return r.ok ? 0 : 1;
  },
};

export default {
  name: 'chain',
  summary: 'one network of the chain table: its x402 terms, the unsigned payment for your wallet, a block proven under the superroot, your agent listed (taifoon <network> <verb> is the same)',
  usage: [
    ['chain quote <network> [<wall>]', 'the wall’s live x402 terms on that network: scheme, amount, asset, payee, facilitators (a class id or a /v1 path; default the first class wall the layer lists)'],
    ['chain pay <network> --from <address> [--wall w] [--input json] [--scheme s] [--facilitator id] [--rpc url] [--out plan.json]', 'the UNSIGNED payment for your own wallet: EIP-3009 typed data, an Incentiv transaction or user operation, Starknet SNIP-12 typed data'],
    ['chain header --plan plan.json --signed <signature | 0x02… | @userop.json | [felts]>', 'the PAYMENT-SIGNATURE header of the signed payment and the one request to send'],
    ['chain prove <network> <block> [--rpc url]', 'the block proven under the Taifoon superroot, its hash held against the chain’s own RPC'],
    ['chain list <network> <agent id> [--card url] [--markets a,b]', 'register your agent as a seller and list it on the discovery markets, once (your key)'],
  ],
  valued: ['from', 'wall', 'input', 'scheme', 'facilitator', 'rpc', 'out', 'plan', 'signed', 'card', 'markets'],
  async run(ctx, rest) {
    const h = subs[rest[0]];
    if (!h) { ctx.fail(`usage: ${this.usage.map(([u]) => `taifoon ${u.split(' [')[0]}`).join(' · ')}`); return 2; }
    return h(ctx, rest.slice(1));
  },
};
