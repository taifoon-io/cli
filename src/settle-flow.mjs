// _JOIN_SETTLE_v1_ (2026-10-17): the outside tenant's settle loop, non-custodial end to end, and the read side of the vault.
//   plan    POST /v1/settle answers the unsigned calls of one paid call (approve-deposit · fund-job · submit · complete · capture),
//           each naming its signer (the buyer, the seller of record, anyone)
//   sign    the tenant signs every call with ITS OWN key on its own machine. The CLI never holds or sends a key: `settle run`
//           hands each call to the tenant's own signer (Foundry's `cast mktx`, reading the key from an environment variable the
//           tenant names), or the tenant signs in any wallet and passes the signed bytes to `settle send`
//   relay   eth_sendRawTransaction on /gw/rpc/<chain>: the gateway checks the bytes, writes one `settle` envelope per transaction
//           to the coord pipe (with its agreement: feature rpc, hop settled, evidence the tx) and the ONE EVM carrier relays it;
//           the answer carries the hash and the envelope id (x-taifoon-envelope)
//   status  the job's lifecycle (GET /v1/hire/lifecycle/:job?chain=) and its settle record (GET /v1/settle/:job)
// Both doors (the CLI and `taifoon mcp`) call settleStatus and vaultStatus; relaying and signing are CLI only (capabilities kind act).
// Vault: the tenant vault (an HD-derived address per tenant, or the tenant's own keys) is under review; until it ships, the key a
// tenant holds is what pays, and vault status reads that key's balance, its energy used and its credited payments.

const HEX = /^0x[0-9a-fA-F]+$/;
const H32 = /^0x[0-9a-fA-F]{64}$/;

/** The JSON-RPC body that relays one signed transaction. Pure. */
export function relayBody(raw) {
  if (typeof raw !== 'string' || !HEX.test(raw) || raw.length % 2) return { ok: false, why: 'a signed transaction is 0x-prefixed hex' };
  return { ok: true, body: { jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] } };
}

/** The signer a plan call names: 'buyer' · 'seller' · 'anyone'. Pure. */
export function signerOf(call) {
  const s = String(call?.signer ?? '').toLowerCase();
  if (s.startsWith('the seller')) return 'seller';
  if (s.startsWith('the buyer')) return 'buyer';
  if (s.startsWith('anyone')) return 'anyone';
  return s.includes('seller') && !s.includes('buyer') ? 'seller' : 'buyer';
}

/** The calls of a settle plan, checked, in order. Pure. */
export function callsOf(plan) {
  const p = plan?.plan ?? plan;
  const calls = Array.isArray(p?.calls) ? p.calls : null;
  if (!calls?.length) return { ok: false, why: 'the plan carries no calls (POST /v1/settle answers them)' };
  for (const [i, c] of calls.entries()) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(c.to ?? ''))) return { ok: false, why: `call ${i + 1} has no target address` };
    if (!HEX.test(String(c.data ?? ''))) return { ok: false, why: `call ${i + 1} has no calldata` };
  }
  return { ok: true, chainId: Number(p.chainId ?? calls[0].chainId), jobId: p.jobId ?? null, calls: calls.map((c) => ({ action: c.action, signer: signerOf(c), to: c.to, data: c.data, value: String(c.value ?? '0') })) };
}

/** Relay one signed transaction through the gateway. `post` is a keyed POST of the caller (the CLI context). */
export async function relaySigned({ chain, raw }, { post }) {
  if (!/^\d+$/.test(String(chain ?? ''))) return { ok: false, error: 'the chain is a numeric id (36927, 8453 …)' };
  const b = relayBody(raw); if (!b.ok) return { ok: false, error: b.why };
  const r = await post(`/gw/rpc/${chain}`, b.body, { timeoutMs: 90_000 });
  const tx = r.json?.result ?? null;
  if (!H32.test(String(tx ?? ''))) return { ok: false, status: r.status, error: r.json?.error?.message ?? r.error ?? `HTTP ${r.status}`, rpc_error: r.json?.error ?? null };
  return { ok: true, chain: Number(chain), tx, envelope: r.taifoon?.envelope ?? null, bundle: r.taifoon?.bundle ?? null, receipt: r.taifoon?.receipt ?? null, fee: r.taifoon?.fee ?? null };
}

/** A settled job, read back: its lifecycle state and its settle record. Both doors. */
export async function settleStatus(args = {}, { get }) {
  const job = String(args.job ?? '').toLowerCase(); const chain = String(args.chain ?? '36927');
  if (!H32.test(job)) return { ok: false, error: 'the job id is 0x and 64 hex characters (the plan answers it as jobId)' };
  if (!/^\d+$/.test(chain)) return { ok: false, error: 'the chain is a numeric id' };
  const [lc, rec] = await Promise.all([get(`/v1/hire/lifecycle/${job}?chain=${chain}`), get(`/v1/settle/${job}`)]);
  const l = lc?.json ?? {};
  return { ok: Boolean(lc?.ok || rec?.ok), job, chain: Number(chain), state: l.state ?? l.status ?? null, terminal: l.terminal ?? null,
    record: rec?.ok ? { source: rec.json?.source ?? null, buyer: rec.json?.buyer ?? null, seller: rec.json?.seller ?? null, price: rec.json?.price ?? null } : null,
    ops: [`GET /v1/hire/lifecycle/${job}?chain=${chain}`, `GET /v1/settle/${job}`] };
}

/** What pays for a tenant's use today, read in one call: the key's balance, its energy used, its credited payments. Both doors. */
export async function vaultStatus(args = {}, { get }) {
  const window = ['1d', '7d', '30d', 'month'].includes(String(args.window)) ? String(args.window) : '7d';
  const [k, u, rc] = await Promise.all([get('/v1/access/key', { withKey: true }), get(`/v1/access/usage?window=${window}`, { withKey: true }), get('/v1/access/receipts', { withKey: true })]);
  if (k?.status === 401 || k?.status === 403) return { ok: false, error: 'vault status reads with your key: taifoon login --free gets one, with no payment' };
  const kj = k?.json ?? {}; const uj = u?.json ?? {}; const rj = rc?.json ?? {};
  const receipts = Array.isArray(rj.receipts) ? rj.receipts : Array.isArray(rj.items) ? rj.items : [];
  return { ok: Boolean(k?.ok), payer: { kind: 'key', prefix: kj.key?.prefix ?? null, tier: kj.tier ?? null },
    vault: { state: 'not_created', why: 'the tenant vault (an HD-derived address per tenant, or your own keys) is in review; until it ships, the key you hold pays' },
    balance: kj.balance ?? null, plan: kj.plan?.active ? { name: kj.plan.name, days_left: kj.plan.days_left } : null,
    energy: { window, ...(uj.totals ?? uj.total ?? {}), families: uj.families ?? uj.by_family ?? null },
    credited: receipts.slice(0, 10),
    top_up: 'taifoon buy <dollars> --chain base (GET /v1/access/quote)', ops: ['GET /v1/access/key', `GET /v1/access/usage?window=${window}`, 'GET /v1/access/receipts'] };
}
