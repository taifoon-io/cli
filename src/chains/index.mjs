// The ecosystem libraries: one object per network of the chain table (networks.mjs) with the four things a builder on that chain does.
//   quote({ wall })                         the wall's live x402 terms for this network (terms.mjs)
//   pay({ wall, from, input, … })           the UNSIGNED payment for the builder's own wallet: EIP-3009 typed data (exact on an EVM chain),
//                                           a type-2 transaction or an ERC-4337 operation (Incentiv), SNIP-12 typed data (Starknet)
//   header(plan, signed)                    the PAYMENT-SIGNATURE header of the signed payment, and the request to send with it
//   prove(block, { rpc })                   one block proven under the Taifoon superroot, held against the chain's own RPC (proof.mjs)
//   list({ agent, card, markets }, key)     the agent registered as a seller once and listed on the discovery markets (one key)
// Nothing here holds a key, signs or sends a payment; every read is a /v1 call or the chain's RPC. Reasons, never sentences: the CLI
// words them from text.json.
import { randomBytes } from 'node:crypto';
import { getterOf } from '../run.mjs';
import { DEFAULT_LAYER } from '../api.mjs';
import { NETWORKS, networkOf } from './networks.mjs';
import { readTerms } from './terms.mjs';
import { exactPaymentOf, exactPayloadOf } from './evm.mjs';
import { EOA_SCHEME, USEROP_SCHEME, eoaPaymentOf, incentivPayloadOf, nonceKeyOf, readEoaChain, readUseropNonce, useropPaymentOf, validUntilOf } from './incentiv.mjs';
import { starknetPaymentOf, starknetPayloadOf } from './starknet.mjs';
import { proveBlock, rpcOf, rpcUrlOf } from './proof.mjs';

export { NETWORKS, networkOf };
export const PLAN_SCHEMA = 'taifoon.chain.payment_plan.v1';
const rand32 = () => `0x${randomBytes(32).toString('hex')}`;

/** the unsigned payment of one accept: dispatched on the network's family and the accept's scheme */
async function paymentOf(network, t, a, args, deps) {
  const base = { network, accepted: a.raw, from: args.from, nowS: args.nowS };
  if (network.family === 'starknet') return starknetPaymentOf({ ...base, nonce: args.nonce ?? rand32().slice(0, 64) });
  if (a.scheme === 'exact') return exactPaymentOf({ ...base, facilitators: t.facilitators, facilitator: args.facilitator ?? null, nonce: args.nonce ?? rand32() });
  if (a.scheme !== EOA_SCHEME && a.scheme !== USEROP_SCHEME) return { ok: false, reason: 'scheme_unsupported', scheme: a.scheme };
  const url = await rpcUrlOf(network, { get: deps.get, rpc: args.rpc ?? null });
  if (!url) return { ok: false, reason: 'chain_unread' };
  const call = rpcOf(url, deps.fetch);
  if (a.scheme === EOA_SCHEME) return eoaPaymentOf({ ...base, chain: args.chain ?? await readEoaChain(call, args.from) ?? undefined });
  const paymentId = args.nonce ?? rand32();
  const validUntil = validUntilOf(a.raw, base.nowS);
  const nonce = args.chain?.nonce ?? await readUseropNonce(call, a.raw.extra?.entryPoint, args.from, nonceKeyOf(paymentId, validUntil));
  return useropPaymentOf({ ...base, paymentId, nonce });
}

/**
 * pay: read the wall's terms, take the accept of the scheme asked for (the wall's first for this network when none is named) and build
 * the unsigned payment of that exact request. → a plan (PLAN_SCHEMA) | { ok: false, reason, … }
 */
export async function pay(network, args, deps) {
  const t = await readTerms({ network, wall: args.wall ?? null }, deps);
  if (!t.ok) return t;
  const a = args.scheme ? t.accepts.find((x) => x.scheme === args.scheme) : t.accepts[0];
  if (!a) return { ok: false, reason: 'scheme_not_offered', network: network.caip2, offered: t.accepts.map((x) => x.scheme) };
  const p = await paymentOf(network, t, a, { ...args, nowS: args.nowS ?? Math.floor((deps.now?.() ?? Date.now()) / 1000) }, deps);
  if (!p.ok) return { ...p, network: network.caip2 };
  const url = t.resource?.url ?? `${deps.base ?? DEFAULT_LAYER}${t.wall}`;
  return { ...p, ok: true, schema: PLAN_SCHEMA, unsigned: true, network: network.caip2, chain_id: network.chain_id, scheme: a.scheme, wall: t.wall,
    resource: t.resource, request: { method: 'POST', url, body: args.input === undefined ? {} : { input: args.input } }, signer: args.from };
}

/** header: the signed payment as the x402 v2 PAYMENT-SIGNATURE header. signed: the signature (exact), the raw transaction or the
 *  signed user operation (Incentiv), the signature felts (Starknet). Pure. */
export function header(plan, signed) {
  if (plan?.schema !== PLAN_SCHEMA) return { ok: false, reason: 'bad_plan' };
  const p = plan.network.startsWith('starknet:') ? starknetPayloadOf(plan, signed)
    : plan.scheme === 'exact' ? exactPayloadOf(plan.typed_data, signed) : incentivPayloadOf(plan, signed);
  if (!p.ok) return p;
  const payment = { x402Version: 2, ...(plan.resource ? { resource: plan.resource } : {}), accepted: plan.accepted, payload: p.payload };
  return { ok: true, header: Buffer.from(JSON.stringify(payment)).toString('base64'), payment, request: plan.request };
}

/** list: register the agent as a seller (its card, its id on this chain) and ask the list step for the discovery markets. deps.post keyed */
export async function list(network, { agent = null, card = null, markets = null }, { post }) {
  const id = agent !== null && /^\d+$/.test(String(agent)) ? Number(agent) : null;
  if (id === null && !card) return { ok: false, reason: 'agent_required', network: network.caip2 };
  const chain = network.chain_id ?? network.proof_chain;
  const steps = [];
  const reg = await post('/v1/agents/register', { ...(card ? { card_url: card } : {}), chainId: chain, ...(id !== null ? { agentId: id } : {}) });
  steps.push({ step: 'register', ok: reg.ok, status: reg.status, code: reg.json?.code ?? null, answer: reg.json });
  if (id !== null) {
    const l = await post('/v1/list', { agent: `${chain}:${id}`, ...(markets ? { markets } : {}) });
    steps.push({ step: 'list', ok: l.ok, status: l.status, code: l.json?.code ?? null, id: l.json?.list?.id ?? null, answer: l.json });
  }
  return { ok: steps.every((s) => s.ok), network: network.caip2, agent: id !== null ? `${chain}:${id}` : card, steps };
}

/** the library of one network: `ecosystem('avalanche')`, bound to a layer (default the public one) and, for list, a relayer key */
export function ecosystem(word, { layer = DEFAULT_LAYER, key = null, fetch: fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const network = networkOf(word);
  if (!network) throw new Error(`chain-kinds.json has no network ${word}`);
  const g = getterOf({ base: layer, key, fetchImpl });
  const deps = { get: g.get, fetch: fetchImpl, now, base: g.base };
  return Object.freeze({
    network,
    quote: (o = {}) => readTerms({ network, wall: o.wall ?? null }, deps),
    pay: (o) => pay(network, o, deps),
    header,
    prove: (block, o = {}) => proveBlock({ network, block, rpc: o.rpc ?? null }, deps),
    list: (o) => list(network, o, { post: (path, body) => g.post(path, body, { withKey: true }) }),
  });
}

// the two reads both doors serve (the CLI verbs and the MCP tools chain_quote, chain_prove): runners of the capability table
export async function chainQuote(args, deps) {
  const network = networkOf(args.network);
  return network ? readTerms({ network, wall: args.wall ?? null }, deps) : { ok: false, reason: 'unknown_network', network: args.network ?? null };
}
export async function chainProve(args, deps) {
  const network = networkOf(args.network);
  return network ? proveBlock({ network, block: args.block, rpc: args.rpc ?? null }, { fetch: globalThis.fetch, ...deps }) : { ok: false, reason: 'unknown_network', network: args.network ?? null };
}
