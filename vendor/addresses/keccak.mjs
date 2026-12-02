/**
 * keccak.mjs — keccak256 (the Ethereum hash, original Keccak padding 0x01…0x80, not SHA3-256), zero dependencies.
 *
 * The observatory pins every event's topic0 in config.json; the whitepaper's decoder rule is that each topic hash is
 * re-derived from its signature in tests, so a typo cannot quietly mismatch live traffic. Node's crypto has sha3-256
 * but not keccak256, hence this file. 32-bit lanes in a typed array: a 64 KB envelope payload hashes in a few milliseconds.
 *
 *   keccak256(bytes | string) → '0x' + 64 hex      (a string is hashed as UTF-8)
 *   topic0('Deposit(address,address,uint256,uint256)') → the event's topic0
 */
// The state is 25 lanes of 64 bits kept as 50 32-bit halves (lo, hi) in one Uint32Array: no BigInt in the permutation.
const RC = [
  0x00000001, 0x00000000, 0x00008082, 0x00000000, 0x0000808a, 0x80000000, 0x80008000, 0x80000000, 0x0000808b, 0x00000000, 0x80000001, 0x00000000,
  0x80008081, 0x80000000, 0x00008009, 0x80000000, 0x0000008a, 0x00000000, 0x00000088, 0x00000000, 0x80008009, 0x00000000, 0x8000000a, 0x00000000,
  0x8000808b, 0x00000000, 0x0000008b, 0x80000000, 0x00008089, 0x80000000, 0x00008003, 0x80000000, 0x00008002, 0x80000000, 0x00000080, 0x80000000,
  0x0000800a, 0x00000000, 0x8000000a, 0x80000000, 0x80008081, 0x80000000, 0x00008080, 0x80000000, 0x80000001, 0x00000000, 0x80008008, 0x80000000,
]; // round constants as (lo, hi) pairs
// rotation offsets, lane index x + 5y
const R = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
// pi: lane x + 5y moves to y + 5((2x + 3y) mod 5)
const PI = Array.from({ length: 25 }, (_, i) => { const x = i % 5; const y = (i / 5) | 0; return y + 5 * ((2 * x + 3 * y) % 5); });

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

function f(s) {
  const C = new Uint32Array(10); const B = new Uint32Array(50);
  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) {
      C[2 * x] = s[2 * x] ^ s[2 * x + 10] ^ s[2 * x + 20] ^ s[2 * x + 30] ^ s[2 * x + 40];
      C[2 * x + 1] = s[2 * x + 1] ^ s[2 * x + 11] ^ s[2 * x + 21] ^ s[2 * x + 31] ^ s[2 * x + 41];
    }
    for (let x = 0; x < 5; x++) {
      const a = (x + 4) % 5; const b = (x + 1) % 5;
      const lo = C[2 * a] ^ ((C[2 * b] << 1) | (C[2 * b + 1] >>> 31));
      const hi = C[2 * a + 1] ^ ((C[2 * b + 1] << 1) | (C[2 * b] >>> 31));
      for (let y = 0; y < 25; y += 5) { s[2 * (x + y)] ^= lo; s[2 * (x + y) + 1] ^= hi; }
    }
    for (let i = 0; i < 25; i++) {
      const lo = s[2 * i]; const hi = s[2 * i + 1]; const n = R[i]; const j = 2 * PI[i];
      if (n === 0) { B[j] = lo; B[j + 1] = hi; } else if (n < 32) { B[j] = (lo << n) | (hi >>> (32 - n)); B[j + 1] = (hi << n) | (lo >>> (32 - n)); } else if (n === 32) { B[j] = hi; B[j + 1] = lo; } else { const m = n - 32; B[j] = (hi << m) | (lo >>> (32 - m)); B[j + 1] = (lo << m) | (hi >>> (32 - m)); }
    }
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) {
        const i = 2 * (x + y); const i1 = 2 * (((x + 1) % 5) + y); const i2 = 2 * (((x + 2) % 5) + y);
        s[i] = B[i] ^ (~B[i1] & B[i2]); s[i + 1] = B[i + 1] ^ (~B[i1 + 1] & B[i2 + 1]);
      }
    }
    s[0] ^= RC[2 * round]; s[1] ^= RC[2 * round + 1];
  }
}

export function keccak256(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const rate = 136;
  const padLen = rate - (bytes.length % rate);
  const msg = new Uint8Array(bytes.length + padLen);
  msg.set(bytes);
  msg[bytes.length] ^= 0x01;
  msg[msg.length - 1] ^= 0x80;
  const s = new Uint32Array(50);
  const view = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
  for (let off = 0; off < msg.length; off += rate) {
    for (let i = 0; i < rate / 4; i++) s[i] ^= view.getUint32(off + 4 * i, true);
    f(s);
  }
  let hex = '0x';
  for (let i = 0; i < 8; i++) for (let b = 0; b < 32; b += 8) hex += HEX[(s[i] >>> b) & 0xff];
  return hex;
}

/** the topic0 of an event signature, e.g. 'Transfer(address,address,uint256)' */
export const topic0 = (signature) => keccak256(signature);

/** hex string (with or without 0x) → bytes */
export function hexBytes(hex) {
  const h = String(hex).replace(/^0x/, '');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
