// taifoon settle — one paid call settled by an outside tenant, non-custodial (_JOIN_SETTLE_v1_, src/settle-flow.mjs):
//   settle plan    POST /v1/settle: the unsigned calls, each naming its signer
//   settle send    relay ONE transaction you signed anywhere (a wallet, cast, a hardware key) through /gw/rpc/<chain>
//   settle run     sign every call of a saved plan with YOUR OWN signer (Foundry's cast) and relay each in order
//   settle status  the job's lifecycle and its settle record
// The CLI never holds, reads or sends a private key: `run` hands each call to `cast mktx` with the keystore account you name
// (--buyer-account / --seller-account: cast asks for its password) or with the key in an environment variable you name
// (--buyer-key-env / --seller-key-env: the value goes only to cast, a process on your machine).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { kv, rule } from '../brand.mjs';
import { callsOf, relaySigned, settleStatus } from '../settle-flow.mjs';
import { DEVNET_RPC } from './pools.mjs';

const PUBLIC_RPC = { 36927: DEVNET_RPC }; // the devnet's public RPC, the one literal pools.mjs already holds
const BODY = ['kind', 'chainId', 'buyer', 'seller', 'price', 'evidence', 'pool', 'via', 'tenant'];

/** the arguments `cast mktx` takes for one call and one signer. Pure (the key's value never appears here, only its source). */
export function castArgs({ call, rpc, legacy, account, keyEnv }) {
  const a = ['mktx', '--rpc-url', rpc, call.to, call.data, '--value', String(call.value ?? '0')];
  if (legacy) a.push('--legacy');
  if (account) a.push('--account', account); else if (keyEnv) a.push('--private-key', `$${keyEnv}`);
  return a;
}

export default {
  name: 'settle',
  summary: 'settle one paid call as an outside tenant: plan, sign with your own key, relay, status',
  usage: [
    ['settle plan --kind agent --chainId 36927 --buyer 0x… --seller 0x… --price <units> --evidence 0x… [--ref <id>] [--out plan.json]', 'POST /v1/settle: the unsigned calls, each naming its signer'],
    ['settle send <chain> <signed 0x…>', 'relay one transaction you signed through /gw/rpc/<chain>: the hash and its pipe envelope'],
    ['settle run <plan.json> (--buyer-account <name> | --buyer-key-env <VAR>) (--seller-account <name> | --seller-key-env <VAR>) [--rpc <url>] [--legacy]', 'sign every call with your own signer (cast) and relay each in order'],
    ['settle status <job> [--chain <id>]', 'the job\'s lifecycle and its settle record'],
  ],
  valued: ['kind', 'chainId', 'buyer', 'seller', 'price', 'evidence', 'ref', 'out', 'chain', 'rpc', 'buyer-account', 'buyer-key-env', 'seller-account', 'seller-key-env'],
  async run(ctx, rest) {
    const sub = rest[0];
    if (sub === 'plan') {
      const body = Object.fromEntries(BODY.filter((k) => ctx.f[k] !== undefined && ctx.f[k] !== true).map((k) => [k, k === 'chainId' ? Number(ctx.f[k]) : String(ctx.f[k])]));
      if (ctx.f.ref) body.ref = { id: String(ctx.f.ref) };
      const r = await ctx.post('/v1/settle', body);
      if (!r.ok) { ctx.fail(`the settle plan: ${r.json?.error ?? r.error ?? `HTTP ${r.status}`}`); return 1; }
      if (typeof ctx.f.out === 'string') (await import('node:fs')).writeFileSync(ctx.f.out, JSON.stringify(r.json, null, 2));
      if (ctx.json) { ctx.emit({ ok: true, unsigned: true, plan: r.json }); return 0; }
      const c = callsOf(r.json);
      ctx.line(rule(ctx.p, `settle plan · job ${r.json.jobId}`));
      ctx.line(kv(ctx.p, [['chain', String(r.json.chainId)], ['price', `${r.json.price} (premium ${r.json.premium}, deposit ${r.json.deposit})`], ['deadline', String(r.json.deadline)], ...(c.ok ? c.calls.map((x, i) => [`${i + 1} ${x.action}`, `${x.signer} → ${x.to}`]) : [])]));
      ctx.line(typeof ctx.f.out === 'string' ? `  saved ${ctx.f.out} · next: taifoon settle run ${ctx.f.out} --buyer-account … --seller-account …` : '  save it with --out plan.json, then taifoon settle run plan.json');
      return 0;
    }
    if (sub === 'send') {
      const out = await relaySigned({ chain: rest[1], raw: rest[2] }, { post: ctx.post });
      if (!out.ok) { ctx.fail(`relay: ${out.error}`); return 1; }
      if (ctx.json) { ctx.emit(out); return 0; }
      ctx.line(kv(ctx.p, [['tx', out.tx], ['envelope', out.envelope ?? '—'], ['receipt', out.receipt ?? '—'], ['fee', out.fee ?? '—']]));
      return 0;
    }
    if (sub === 'run') {
      let plan; try { plan = JSON.parse(readFileSync(String(rest[1]), 'utf8')); } catch (e) { ctx.fail(`read the plan: ${e.message}`); return 2; }
      const c = callsOf(plan); if (!c.ok) { ctx.fail(c.why); return 2; }
      const rpc = typeof ctx.f.rpc === 'string' ? ctx.f.rpc : PUBLIC_RPC[c.chainId];
      if (!rpc) { ctx.fail(`name an RPC for chain ${c.chainId} with --rpc (cast reads the nonce and gas from it)`); return 2; }
      const who = { buyer: { account: ctx.f['buyer-account'], keyEnv: ctx.f['buyer-key-env'] }, seller: { account: ctx.f['seller-account'], keyEnv: ctx.f['seller-key-env'] } };
      who.anyone = who.buyer;
      for (const [role, s] of Object.entries(who)) if (role !== 'anyone' && c.calls.some((x) => (x.signer === role || (role === 'buyer' && x.signer === 'anyone'))) && !s.account && !s.keyEnv) { ctx.fail(`the plan has ${role} calls: name --${role}-account or --${role}-key-env`); return 2; }
      const results = [];
      for (const call of c.calls) {
        const s = who[call.signer];
        const args = castArgs({ call, rpc, legacy: Boolean(ctx.f.legacy), account: typeof s.account === 'string' ? s.account : null, keyEnv: typeof s.keyEnv === 'string' ? s.keyEnv : null });
        if (args.includes(`$${s.keyEnv}`)) { const v = ctx.env[s.keyEnv]; if (!v) { ctx.fail(`${s.keyEnv} is not set in this shell`); return 2; } args[args.indexOf(`$${s.keyEnv}`)] = v; }
        let raw;
        try { raw = execFileSync('cast', args, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'] }).trim(); }
        catch (e) { ctx.fail(`${call.action}: cast mktx failed: ${String(e.stderr ?? e.message).split('\n')[0].slice(0, 200)} (install Foundry, or sign elsewhere and use taifoon settle send)`); return 1; }
        const out = await relaySigned({ chain: c.chainId, raw }, { post: ctx.post });
        results.push({ action: call.action, signer: call.signer, ...out });
        if (!out.ok) { ctx.fail(`${call.action}: ${out.error}`); break; }
        ctx.line(`  ✓ ${call.action.padEnd(16)} ${call.signer.padEnd(7)} ${out.tx}  envelope ${out.envelope ?? '—'}`);
        await new Promise((r) => setTimeout(r, 4000)); // the next call reads state this one wrote
      }
      if (ctx.json) ctx.emit({ ok: results.every((x) => x.ok), job: c.jobId, chain: c.chainId, results });
      else if (c.jobId) ctx.line(`  next: taifoon settle status ${c.jobId} --chain ${c.chainId}`);
      return results.every((x) => x.ok) && results.length === c.calls.length ? 0 : 1;
    }
    if (sub === 'status') {
      const out = await settleStatus({ job: rest[1], chain: ctx.f.chain ?? '36927' }, { get: ctx.get });
      if (ctx.json) { ctx.emit(out); return out.ok ? 0 : 1; }
      if (!out.ok) { ctx.fail(out.error ?? 'no record of that job'); return 1; }
      ctx.line(kv(ctx.p, [['job', out.job], ['chain', String(out.chain)], ['state', `${out.state ?? '—'}${out.terminal ? ' (terminal)' : ''}`], ['record', out.record ? `${out.record.source} · buyer ${out.record.buyer} · seller ${out.record.seller} · price ${out.record.price}` : 'none yet']]));
      return 0;
    }
    ctx.fail('usage: taifoon settle plan | send | run | status · taifoon help settle'); return 2;
  },
};
