// _MANDATE_v1_ on the client: a spend mandate for one agent key (an amount over its life, a number of purchases, an expiry, the rails it
// pays on). The ops, who may call each, the funding and its rails, the EIP-712 MandateGrant a buyer's wallet signs and the receipt row
// are coord's (lang/gen/mandate-client.json, vendored by `coord gen`, row mandate-cli); nothing here types one of them.
// Only the tenant's signed-in owner makes a mandate (no key does), so the client prepares it: the body, and for an allowance the unsigned
// grant typed data the buyer's own wallet signs. The CLI never signs and never sends a payment.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const MANDATE = Object.freeze(JSON.parse(readFileSync(new URL('./generated/coord-lang/mandate-client.json', import.meta.url), 'utf8')));
export const CREATE_PLAN_SCHEMA = 'taifoon.mandate.create_plan.v1';

const WALLET = /^0x[0-9a-f]{40}$/;
const SIG = /^0x[0-9a-f]{130,}$/;
const ID = new RegExp(MANDATE.id_pattern);
const TIME = new RegExp(MANDATE.time);
const KEY = new RegExp(MANDATE.key);
const units = (n) => Number.isSafeInteger(n) && n > 0;

/** { method, path } of one mandate op by its name in the contract (create · read · revoke · pay · receipts) */
export const httpOf = (op) => { const [method, path] = MANDATE.ops[op].split(' '); return { method, path }; };

/** a fresh mandate id the id pattern takes (the client picks it, so the wallet signs it into the grant). `bytes` for a test. */
export function newId(bytes) {
  const m = /^\^([a-z]+_)\[0-9a-f\]\{(\d+)\}\$$/.exec(MANDATE.id_pattern);
  if (!m) throw new TypeError('mandate id_pattern is not prefix + hex');
  const id = `${m[1]}${Buffer.from(bytes ?? randomBytes(Number(m[2]) / 2)).toString('hex')}`;
  if (!ID.test(id)) throw new TypeError('mandate id: wrong length');
  return id;
}

/** the EIP-712 typed data of the grant for these terms, as eth_signTypedData_v4 takes it. Pure. */
export function grantTypedData(t) {
  const g = MANDATE.grant;
  const chainId = t[g.domain.chainId];
  if (!Number.isSafeInteger(chainId)) throw new TypeError('grant.domain.chainId names no numeric field of the terms');
  const message = Object.fromEntries(g.types[g.primary_type].map(({ name }) => [name, t[name]]));
  return {
    types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }], ...g.types },
    primaryType: g.primary_type,
    domain: { name: g.domain.name, version: g.domain.version, chainId },
    message,
  };
}

/**
 * The create plan: the body the signed-in owner sends, and for an allowance the grant its wallet signs. Pure (`now` in ms, `id` given).
 * o: { tenant (allowance), key, amount_units, purchases, expires_at, funding, rails? (default: every rail its funding pays), wallet, chain }
 * → { ok: true, plan } | { ok: false, code: 'bad_param' | 'rail_unknown', field }
 */
export function createPlanOf(o, { now, id }) {
  const bad = (field, code = 'bad_param') => ({ ok: false, code, field });
  if (typeof o.key !== 'string' || !KEY.test(o.key)) return bad('key');
  if (!units(o.amount_units)) return bad('amount_units');
  if (!units(o.purchases)) return bad('purchases');
  if (typeof o.expires_at !== 'string' || !TIME.test(o.expires_at) || Date.parse(o.expires_at) <= now) return bad('expires_at');
  if (!Object.hasOwn(MANDATE.funding, o.funding)) return bad('funding');
  const pays = MANDATE.funding[o.funding];
  const rails = o.rails ?? pays;
  if (!Array.isArray(rails) || !rails.length || new Set(rails).size !== rails.length) return bad('rails');
  if (rails.some((r) => !pays.includes(r))) return bad('rails', 'rail_unknown');
  if (!ID.test(id)) return bad('id');
  const body = { id, key: o.key, amount_units: o.amount_units, purchases: o.purchases, expires_at: o.expires_at, funding: o.funding, rails };
  if (o.funding !== 'allowance') return { ok: true, plan: { schema: CREATE_PLAN_SCHEMA, unsigned: true, op: MANDATE.ops.create, body } };
  const wallet = typeof o.wallet === 'string' ? o.wallet.toLowerCase() : '';
  if (!WALLET.test(wallet)) return bad('wallet');
  if (!MANDATE.grant.chains.includes(o.chain)) return bad('chain');
  if (typeof o.tenant !== 'string' || !o.tenant) return bad('tenant');
  const terms = { tenant: o.tenant, id, key: o.key, amount_units: o.amount_units, purchases: o.purchases, expires_at: o.expires_at, rails, chain: o.chain };
  return { ok: true, plan: { schema: CREATE_PLAN_SCHEMA, unsigned: true, op: MANDATE.ops.create, body: { ...body, wallet }, signer: wallet, typed_data: grantTypedData(terms) } };
}

/** the create body with the wallet's grant folded in (an allowance), or the plan's body (a card balance). Pure. */
export function createBodyOf(plan, signature) {
  if (plan?.schema !== CREATE_PLAN_SCHEMA) return { ok: false, code: 'not_a_create_plan' };
  if (!plan.typed_data) return { ok: true, body: plan.body };
  const sig = typeof signature === 'string' ? signature.toLowerCase() : '';
  if (!SIG.test(sig)) return { ok: false, code: 'bad_signature' };
  return { ok: true, body: { ...plan.body, grant: { signer: plan.signer, sig, chain: plan.typed_data.domain.chainId } } };
}
