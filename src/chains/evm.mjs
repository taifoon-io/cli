// The x402 `exact` payment on an EVM network (Avalanche, Arc and every other EVM row of the chain table): the UNSIGNED EIP-3009
// TransferWithAuthorization the buyer's wallet signs with eth_signTypedData_v4. The token's EIP-712 domain is the accept's own
// (`extra.name`, `extra.version`, the asset as verifyingContract). Where the 402 offers a choice of facilitators for the network, the
// payment names one in `accepted.extra.facilitator` and pays the accept's amount plus that facilitator's `add_units`. Pure: no key.
export const ADDR = /^0x[0-9a-fA-F]{40}$/;
export const NONCE32 = /^0x[0-9a-fA-F]{64}$/;

const TYPES = Object.freeze({
  EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
  TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }],
});

/** the EIP-3009 typed data of one authorization. Pure. */
export function eip3009TypedData({ accepted, chainId, from, value, validBefore, nonce }) {
  return {
    types: TYPES, primaryType: 'TransferWithAuthorization',
    domain: { name: accepted.extra?.name ?? 'USD Coin', version: accepted.extra?.version ?? '2', chainId, verifyingContract: accepted.asset },
    message: { from, to: accepted.payTo, value: String(value), validAfter: '0', validBefore: String(validBefore), nonce },
  };
}

/** the facilitator a payment names: the id asked for, else the one that adds the least (the 402's order breaks a tie); null with no choice */
export function facilitatorOf(choices, id = null) {
  if (!Array.isArray(choices) || !choices.length) return id ? { ok: false, reason: 'facilitator_not_offered' } : { ok: true, choice: null };
  if (id) { const c = choices.find((x) => x.id === id); return c ? { ok: true, choice: c } : { ok: false, reason: 'facilitator_not_offered', offered: choices.map((x) => x.id) }; }
  return { ok: true, choice: choices.reduce((a, b) => (BigInt(b.add_units ?? 0) < BigInt(a.add_units ?? 0) ? b : a)) };
}

/**
 * The unsigned exact payment for one accept of a network's terms (terms.mjs termsOf → accepts[i].raw).
 * args: { network, accepted, facilitators, facilitator?, from, nowS, nonce } → { ok, accepted (as sent back), typed_data } | { ok: false, reason }
 */
export function exactPaymentOf({ network, accepted, facilitators = [], facilitator = null, from, nowS, nonce }) {
  if (!ADDR.test(String(from ?? ''))) return { ok: false, reason: 'from_required' };
  if (!NONCE32.test(String(nonce ?? ''))) return { ok: false, reason: 'bad_nonce' };
  if (network.family !== 'evm' || accepted?.scheme !== 'exact' || accepted.network !== network.caip2) return { ok: false, reason: 'no_accepted_payment' };
  const f = facilitatorOf(facilitators, facilitator);
  if (!f.ok) return f;
  const value = BigInt(accepted.amount ?? accepted.maxAmountRequired) + BigInt(f.choice?.add_units ?? 0);
  const sent = { ...accepted, amount: value.toString(), ...(accepted.maxAmountRequired !== undefined ? { maxAmountRequired: value.toString() } : {}),
    extra: { ...(accepted.extra ?? {}), ...(f.choice ? { facilitator: f.choice.id } : {}) } };
  const span = Math.min(Number(accepted.maxTimeoutSeconds) || 300, 3600);
  const typed_data = eip3009TypedData({ accepted, chainId: network.chain_id, from, value, validBefore: nowS + span - 10, nonce });
  return { ok: true, sign: 'eth_signTypedData_v4', accepted: sent, facilitator: f.choice, typed_data };
}

/** the x402 `exact` payload for the wallet's signature over the typed data. Pure. */
export function exactPayloadOf(typed_data, signature) {
  if (!/^0x[0-9a-fA-F]{130}$/.test(String(signature ?? ''))) return { ok: false, reason: 'bad_signature' };
  const m = typed_data.message;
  return { ok: true, payload: { signature, authorization: { from: m.from, to: m.to, value: m.value, validAfter: m.validAfter, validBefore: m.validBefore, nonce: m.nonce } } };
}
