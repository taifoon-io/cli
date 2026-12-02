// The few ABI words the payment libraries write (a transfer call, a batch of calls, a packed ERC-4337 operation), over the keccak
// the CLI already vendors. Canonical encoding only: every word is 32 bytes, an address is left-padded, a dynamic value follows its offset.
import { keccak256, hexBytes } from '../../vendor/addresses/keccak.mjs';

export { keccak256, hexBytes };
const strip = (h) => String(h ?? '').replace(/^0x/i, '').toLowerCase();
/** one 32-byte word of an unsigned integer (bigint, number or decimal / 0x string) */
export const word = (v) => BigInt(v).toString(16).padStart(64, '0');
/** one 32-byte word of an address */
export const addressWord = (a) => strip(a).padStart(64, '0');
/** keccak256 of hex bytes */
export const keccakHex = (h) => keccak256(hexBytes(strip(h)));
/** the 4-byte selector of a function signature, as 0x + 8 hex */
export const selectorOf = (signature) => keccak256(signature).slice(0, 10);
/** a minimal 0x quantity (JSON-RPC style) */
export const quantity = (v) => `0x${BigInt(v).toString(16)}`;

/** transfer(to, amount) calldata */
export const transferData = (to, amount) => `${selectorOf('transfer(address,uint256)')}${addressWord(to)}${word(amount)}`;

/** a bytes value as its length word and its right-padded body */
const bytesTail = (h) => { const b = strip(h); return word(b.length / 2) + b.padEnd(Math.ceil(b.length / 64) * 64, '0'); };

/** executeBatch(address[] dest, uint256[] value, bytes[] func) calldata (the Incentiv smart account's batch call) */
export function executeBatchData(calls) {
  const n = calls.length;
  const dest = word(n) + calls.map((c) => addressWord(c.to)).join('');
  const value = word(n) + calls.map((c) => word(c.value ?? 0)).join('');
  const tails = calls.map((c) => bytesTail(c.data));
  let off = 32 * n; const heads = [];
  for (const t of tails) { heads.push(word(off)); off += t.length / 2; }
  const func = word(n) + heads.join('') + tails.join('');
  const head = 32 * 3;
  return `${selectorOf('executeBatch(address[],uint256[],bytes[])')}${word(head)}${word(head + dest.length / 2)}${word(head + dest.length / 2 + value.length / 2)}${dest}${value}${func}`;
}
