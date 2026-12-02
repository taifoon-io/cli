// The buyer's path to a door: the layer's own model doors (by model id) and the door a listed seller names (by its https URL, as
// `taifoon list show` prints it). Read a door's x402 terms, fold one accepted payment into the UNSIGNED EIP-3009 authorization the
// buyer's own wallet signs, and fold that signature into the PAYMENT-SIGNATURE header (x402 v2). Pure: no key, no signature, no
// send; the buyer signs in its wallet and sends the request itself.

import { eip3009TypedData } from './chains/evm.mjs';

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const SIG = /^0x[0-9a-fA-F]{130}$/;
const NONCE = /^0x[0-9a-fA-F]{64}$/;
export const DOOR_PLAN_SCHEMA = 'taifoon.door.payment_plan.v1';

/** a door named by its own https URL (a listed seller's door) rather than by a model id */
export const isDoorUrl = (door) => /^https:\/\/[^\s/]+\/\S*$/.test(String(door ?? ''));

/** the path of a door: a model id is the layer's model door; a door URL is itself */
export const doorPath = (model) => (isDoorUrl(model) ? String(model) : `/v1/chat/completions/${encodeURIComponent(String(model))}`);

/** the resource record a 402 names (x402 v2 carries it at the top level, the layer's walls under x402) */
export const resourceOf = (body) => body?.x402?.resource ?? (body?.resource && typeof body.resource === 'object' ? body.resource : null);

/** the HTTP method a door's 402 says its request takes (the x402 bazaar extension's info.input), or null when it does not say. Pure. */
export function doorMethodOf(body) {
  const i = body?.extensions?.bazaar?.info?.input ?? body?.x402?.extensions?.bazaar?.info?.input ?? null;
  return i?.type === 'http' && typeof i.method === 'string' ? i.method.toUpperCase() : null;
}

/** the one request a buyer sends to a door URL with this input: a GET carries the input as its query, any other method as its JSON
 *  body. Pure. */
export function doorRequestOf(url, method, input) {
  const m = String(method ?? 'POST').toUpperCase();
  if (m !== 'GET') return { method: m, url, body: input ?? {} };
  const u = new URL(url);
  for (const [k, v] of Object.entries(input ?? {})) u.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  return { method: m, url: u.toString() };
}

/** the chain id of a CAIP-2 eip155 network, or null */
export const chainIdOf = (network) => { const m = /^eip155:(\d+)$/.exec(String(network ?? '')); return m ? Number(m[1]) : null; };

/** every `exact` EVM payment a 402 answer accepts, in the door's own order. Pure. */
export function acceptsOf(body) {
  const rows = Array.isArray(body?.x402?.accepts) ? body.x402.accepts : Array.isArray(body?.accepts) ? body.accepts : [];
  return rows.filter((a) => a?.scheme === 'exact' && chainIdOf(a.network) !== null && ADDR.test(String(a.asset ?? '')) && ADDR.test(String(a.payTo ?? '')) && /^\d+$/.test(String(a.amount ?? a.maxAmountRequired ?? '')));
}

/** the door's terms as one record: the networks it takes, each with asset, amount (token units) and payTo. Pure. */
export function termsOf(model, status, body) {
  const accepts = acceptsOf(body);
  if (status !== 402 || !accepts.length) return { ok: false, model, status, code: body?.code ?? (status === 404 ? 'model_not_found' : 'no_terms'), error: body?.error ?? null };
  return { ok: true, model, x402_version: body?.x402?.x402Version ?? null, resource: accepts[0].resource ?? null, price_usdc: body?.terms?.price_usdc ?? null, per: body?.terms?.per ?? null,
    accepts: accepts.map((a) => ({ network: a.network, chain_id: chainIdOf(a.network), asset: a.asset, amount: String(a.amount ?? a.maxAmountRequired), pay_to: a.payTo, max_timeout_s: a.maxTimeoutSeconds ?? null, token: a.extra?.name ?? null })) };
}

/** the runner of the `door terms` row: GET the door with no key; its 402 is the answer */
export async function doorTerms(args, { get }) {
  const model = String(args?.model ?? '').trim();
  if (!model) return { ok: false, code: 'model_required' };
  const r = await get(doorPath(model), { withKey: false });
  const t = termsOf(model, r.status, r.json);
  return t.ok && isDoorUrl(model) ? { ...t, method: doorMethodOf(r.json) } : t;
}

/** the accepted payment of a 402 for this network (the door's first one when none is named), or null. Pure. */
export function pick(accepts, network = null) {
  return (network ? accepts.find((a) => a.network === network) : accepts[0]) ?? null;
}

/**
 * The UNSIGNED payment of one request: the EIP-3009 TransferWithAuthorization the buyer's wallet signs with eth_signTypedData_v4,
 * from its own address to the door's payTo, for the accepted amount, valid for the door's timeout. Pure: `nowS` and `nonce` are given.
 */
export function paymentPlanOf({ model, resource, request, http = null, accepted, from, nowS, nonce }) {
  // resource: the 402's own resource record ({ url, … }); the payment carries it back as the door asked
  if (!ADDR.test(String(from ?? ''))) return { ok: false, code: 'from_required' };
  if (!NONCE.test(String(nonce ?? ''))) return { ok: false, code: 'bad_nonce' };
  const chainId = chainIdOf(accepted?.network);
  if (!accepted || chainId === null) return { ok: false, code: 'no_accepted_payment' };
  const span = Math.min(Number(accepted.maxTimeoutSeconds) || 300, 3600);
  const typed_data = eip3009TypedData({ accepted, chainId, from, value: String(accepted.amount ?? accepted.maxAmountRequired), validBefore: nowS + span - 10, nonce });
  return { ok: true, schema: DOOR_PLAN_SCHEMA, unsigned: true, model, resource: resource && typeof resource === 'object' ? resource : accepted.resource ? { url: accepted.resource } : null, network: accepted.network, accepted, request, ...(http ? { http } : {}), typed_data, signer: from };
}

/** the PAYMENT-SIGNATURE header value (base64 of the x402 v2 payment) for a plan and its wallet signature. Pure. */
export function paymentHeaderOf(plan, signature) {
  if (plan?.schema !== DOOR_PLAN_SCHEMA || !plan.typed_data?.message) return { ok: false, code: 'bad_plan' };
  if (!SIG.test(String(signature ?? ''))) return { ok: false, code: 'bad_signature' };
  const m = plan.typed_data.message;
  const payment = { x402Version: 2, ...(plan.resource ? { resource: plan.resource } : {}), accepted: plan.accepted,
    payload: { signature, authorization: { from: m.from, to: m.to, value: m.value, validAfter: m.validAfter, validBefore: m.validBefore, nonce: m.nonce } } };
  return { ok: true, header: Buffer.from(JSON.stringify(payment)).toString('base64'), payment };
}
