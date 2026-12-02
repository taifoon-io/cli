// The x402 `exact` payment on Starknet (x402 specs/schemes/exact/scheme_exact_starknet.md): the payer's account signs a SNIP-12
// revision 1 typed message of a SNIP-9 v2 OutsideExecution that holds exactly one transfer(payTo, amount) of the asset, with Caller =
// the facilitator's fee payer the 402 names in `extra.feePayer`. The facilitator calls execute_from_outside_v2 and pays the gas.
// The typed data built here passes the wall's own checks of a Starknet payment.
// Felts are written as 0x hex; a block hash is compared padded to 32 bytes (proof.mjs).
import { keccak256 } from './abi.mjs';
import { NONCE32 } from './evm.mjs';

const FELT = /^0x[0-9a-fA-F]{1,64}$/;
/** sn_keccak: keccak256 of the ASCII name cut to 250 bits (a Cairo selector) */
export const snKeccak = (name) => `0x${(BigInt(keccak256(name)) & ((1n << 250n) - 1n)).toString(16)}`;
/** a short string as its felt (SN_MAIN → 0x534e5f4d41494e) */
export const shortString = (s) => `0x${Buffer.from(String(s), 'ascii').toString('hex')}`;
/** the chain id felt of a CAIP-2 Starknet network, or null */
export const chainIdOf = (caip2) => { const m = /^starknet:([A-Z0-9_]{1,31})$/.exec(String(caip2)); return m ? shortString(m[1]) : null; };
const U128 = 1n << 128n;
const hex = (v) => `0x${BigInt(v).toString(16)}`;

const TYPES = Object.freeze({
  StarknetDomain: [{ name: 'name', type: 'shortstring' }, { name: 'version', type: 'shortstring' }, { name: 'chainId', type: 'shortstring' }, { name: 'revision', type: 'shortstring' }],
  OutsideExecution: [{ name: 'Caller', type: 'ContractAddress' }, { name: 'Nonce', type: 'felt' }, { name: 'Execute After', type: 'u128' }, { name: 'Execute Before', type: 'u128' }, { name: 'Calls', type: 'Call*' }],
  Call: [{ name: 'To', type: 'ContractAddress' }, { name: 'Selector', type: 'selector' }, { name: 'Calldata', type: 'felt*' }],
});
const DOMAIN_NAME = 'Account.execute_from_outside';

/**
 * The unsigned Starknet payment for one accept. args: { network, accepted, from (the payer's account), nowS, nonce (a felt, 0x + up to
 * 64 hex; a random one per payment) } → { ok, sign: 'account.signMessage', typed_data } | { ok: false, reason }
 */
export function starknetPaymentOf({ network, accepted, from, nowS, nonce }) {
  if (!FELT.test(String(from ?? '')) || BigInt(from) === 0n) return { ok: false, reason: 'from_required' };
  if (!NONCE32.test(String(nonce ?? '')) && !FELT.test(String(nonce ?? ''))) return { ok: false, reason: 'bad_nonce' };
  const chainId = chainIdOf(accepted?.network);
  if (network.family !== 'starknet' || accepted?.scheme !== 'exact' || accepted.network !== network.caip2 || !chainId) return { ok: false, reason: 'no_accepted_payment' };
  if (!FELT.test(String(accepted.extra?.feePayer ?? ''))) return { ok: false, reason: 'no_fee_payer' };
  const amount = BigInt(accepted.amount ?? accepted.maxAmountRequired);
  const typed_data = {
    types: TYPES, primaryType: 'OutsideExecution',
    domain: { name: DOMAIN_NAME, version: '2', chainId, revision: '1' },
    message: {
      Caller: accepted.extra.feePayer, Nonce: hex(BigInt(nonce) & ((1n << 251n) - 1n)), 'Execute After': 1,
      'Execute Before': nowS + (Number(accepted.maxTimeoutSeconds) || 300),
      Calls: [{ To: accepted.asset, Selector: snKeccak('transfer'), Calldata: [accepted.payTo, hex(amount % U128), hex(amount / U128)] }],
    },
  };
  return { ok: true, sign: 'account.signMessage', accepted, typed_data, signer: from };
}

/** the x402 payload for the account's signature (an array of felts). Pure. */
export function starknetPayloadOf(plan, signature) {
  // an array of felts, or the { r, s } a Stark curve signer answers
  const sig = Array.isArray(signature) ? signature.map(String) : signature?.r !== undefined && signature?.s !== undefined ? [String(signature.r), String(signature.s)] : null;
  if (!sig || !sig.length || sig.length > 32 || !sig.every((x) => FELT.test(x) || /^\d+$/.test(x))) return { ok: false, reason: 'bad_signature' };
  return { ok: true, payload: { from: plan.signer, outsideExecution: { typedData: plan.typed_data, signature: sig.map((x) => hex(BigInt(x))) } } };
}
