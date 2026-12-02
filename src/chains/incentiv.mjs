// The two x402 schemes of Incentiv (IncentivNetwork/incentiv-x402-public docs/SPEC.md), whose bridged USDC takes no EIP-3009 authorization:
//   incentiv-eoa-tx   the payer's own type-2 transaction: to = the asset, value 0, data = transfer(payTo, amount), gas at most the spec's
//                     cap, one access-list entry whose address carries the deadline ("x402" + validUntil as uint64 + 8 zero bytes), so the
//                     signature covers it. The wallet signs it with eth_signTransaction; the facilitator submits it.
//   incentiv-userop   an ERC-4337 v0.7 operation of the payer's smart account: callData = executeBatch([asset], [0], [transfer(payTo,
//                     amount)]), its nonce on the lane keccak256(abi.encode(paymentId, validUntil)) >> 64, signed by the owner over the
//                     EIP-191 hash of userOpHash. The gas fields are the bundler's to estimate; userOpHashOf hashes the filled operation.
// The scheme names, the asset, the payee, the amount, the timeout and the EntryPoint are the 402's; nothing here is typed per network.
import { addressWord, executeBatchData, keccakHex, quantity, selectorOf, transferData, word } from './abi.mjs';
import { ADDR, NONCE32 } from './evm.mjs';

export const EOA_SCHEME = 'incentiv-eoa-tx';
export const USEROP_SCHEME = 'incentiv-userop';
/** the most gas an incentiv-eoa-tx transaction may name (SPEC.md 3.3 rule 3), and the longest deadline window (2.1) */
export const EOA_GAS_CAP = 120_000n;
export const MAX_WINDOW_S = 300;
const MARKER = Buffer.from('x402').toString('hex');

/** the deadline marker address: "x402", validUntil as a big-endian uint64, 8 zero bytes. Pure. */
export const deadlineMarker = (validUntil) => `0x${MARKER}${BigInt(validUntil).toString(16).padStart(16, '0')}${'0'.repeat(16)}`;
/** the deadline a payment binds: now plus the 402's window, capped at the spec's */
export const validUntilOf = (accepted, nowS) => nowS + Math.min(Number(accepted.maxTimeoutSeconds) || 120, MAX_WINDOW_S);

/**
 * The unsigned incentiv-eoa-tx transaction. chain: { nonce, maxFeePerGas, maxPriorityFeePerGas } read from the chain for `from`
 * (readEoaChain). → { ok, sign: 'eth_signTransaction', transaction, valid_until } | { ok: false, reason }
 */
export function eoaPaymentOf({ network, accepted, from, nowS, chain }) {
  if (!ADDR.test(String(from ?? ''))) return { ok: false, reason: 'from_required' };
  if (accepted?.scheme !== EOA_SCHEME || accepted.network !== network.caip2) return { ok: false, reason: 'no_accepted_payment' };
  if (chain?.nonce === undefined || chain?.maxFeePerGas === undefined) return { ok: false, reason: 'chain_unread' };
  const valid_until = validUntilOf(accepted, nowS);
  const transaction = { type: '0x2', chainId: quantity(network.chain_id), from, to: accepted.asset, value: '0x0', nonce: quantity(chain.nonce),
    gas: quantity(EOA_GAS_CAP), maxFeePerGas: quantity(chain.maxFeePerGas), maxPriorityFeePerGas: quantity(chain.maxPriorityFeePerGas ?? 0),
    data: transferData(accepted.payTo, accepted.amount ?? accepted.maxAmountRequired), accessList: [{ address: deadlineMarker(valid_until), storageKeys: [] }] };
  return { ok: true, sign: 'eth_signTransaction', accepted, transaction, valid_until };
}

/** the nonce lane key of a payment: the top 192 bits of keccak256(abi.encode(bytes32 paymentId, uint64 validUntil)) (SPEC.md 4.3 rule 2) */
export const nonceKeyOf = (paymentId, validUntil) => BigInt(keccakHex(`${String(paymentId).slice(2)}${word(validUntil)}`)) >> 64n;

/**
 * The unsigned incentiv-userop operation: sender, the nonce on the payment's lane (EntryPoint.getNonce(sender, key), read by
 * readUseropNonce), callData; the gas fields come from the bundler. → { ok, sign: 'personal_sign(userOpHash)', user_operation, … }
 */
export function useropPaymentOf({ network, accepted, from, nowS, paymentId, nonce }) {
  if (!ADDR.test(String(from ?? ''))) return { ok: false, reason: 'from_required' };
  if (!NONCE32.test(String(paymentId ?? ''))) return { ok: false, reason: 'bad_nonce' };
  if (accepted?.scheme !== USEROP_SCHEME || accepted.network !== network.caip2 || !ADDR.test(String(accepted.extra?.entryPoint ?? ''))) return { ok: false, reason: 'no_accepted_payment' };
  if (nonce === undefined || nonce === null) return { ok: false, reason: 'chain_unread' };
  const valid_until = validUntilOf(accepted, nowS);
  const callData = executeBatchData([{ to: accepted.asset, value: 0, data: transferData(accepted.payTo, accepted.amount ?? accepted.maxAmountRequired) }]);
  return { ok: true, sign: 'personal_sign(userOpHash)', accepted, entry_point: accepted.extra.entryPoint, payment_id: paymentId, valid_until,
    user_operation: { sender: from, nonce: quantity(nonce), callData }, fill: ['callGasLimit', 'verificationGasLimit', 'preVerificationGas', 'maxFeePerGas', 'maxPriorityFeePerGas'] };
}

const pad16 = (v) => BigInt(v ?? 0).toString(16).padStart(32, '0');
const strip = (h) => String(h ?? '').replace(/^0x/i, '');
/** the EntryPoint v0.7 hash of an unpacked user operation (its gas fields filled). Pure. */
export function userOpHashOf(op, entryPoint, chainId) {
  const initCode = op.factory ? `${strip(op.factory)}${strip(op.factoryData)}` : '';
  const pmd = op.paymaster ? `${strip(op.paymaster)}${pad16(op.paymasterVerificationGasLimit)}${pad16(op.paymasterPostOpGasLimit)}${strip(op.paymasterData)}` : '';
  const packed = addressWord(op.sender) + word(op.nonce) + strip(keccakHex(initCode)) + strip(keccakHex(op.callData))
    + pad16(op.verificationGasLimit) + pad16(op.callGasLimit) + word(op.preVerificationGas) + pad16(op.maxPriorityFeePerGas) + pad16(op.maxFeePerGas)
    + strip(keccakHex(pmd));
  return keccakHex(`${strip(keccakHex(packed))}${addressWord(entryPoint)}${word(chainId)}`);
}

/** the payload of a signed payment of either scheme. Pure. */
export function incentivPayloadOf(plan, signed) {
  if (plan.accepted.scheme === EOA_SCHEME) {
    return /^0x02[0-9a-fA-F]+$/.test(String(signed ?? '')) ? { ok: true, payload: { signedTransaction: signed } } : { ok: false, reason: 'bad_signed_transaction' };
  }
  const op = signed && typeof signed === 'object' ? signed : null;
  if (!op || !ADDR.test(String(op.sender ?? '')) || !/^0x[0-9a-fA-F]+$/.test(String(op.signature ?? ''))) return { ok: false, reason: 'bad_user_operation' };
  return { ok: true, payload: { userOperation: op, userOpHash: userOpHashOf(op, plan.entry_point, plan.chain_id), paymentId: plan.payment_id, validUntil: plan.valid_until } };
}

// ── the chain reads a payment needs (JSON-RPC on the network's RPC; the caller names the RPC) ─────────────────────────────────────
/** nonce and fees of an EOA: the next confirmed nonce (SPEC.md 3.3 rule 5), twice the base fee plus the tip */
export async function readEoaChain(rpc, from) {
  const [nonce, tip, block] = await Promise.all([rpc('eth_getTransactionCount', [from, 'latest']), rpc('eth_maxPriorityFeePerGas', []), rpc('eth_getBlockByNumber', ['latest', false])]);
  if (nonce === null || tip === null || !block?.baseFeePerGas) return null;
  return { nonce: BigInt(nonce), maxPriorityFeePerGas: BigInt(tip), maxFeePerGas: 2n * BigInt(block.baseFeePerGas) + BigInt(tip) };
}
/** EntryPoint.getNonce(sender, key) */
export async function readUseropNonce(rpc, entryPoint, sender, key) {
  const data = `${selectorOf('getNonce(address,uint192)')}${addressWord(sender)}${word(key)}`;
  const r = await rpc('eth_call', [{ to: entryPoint, data }, 'latest']);
  return r === null ? null : BigInt(r);
}
