// The ecosystem libraries (src/chains) on recorded answers: the live 402 of a Taifoon wall and the live proofs and chain blocks of
// test/fixtures/chains-live.json (test/record-chains.mjs), and one real Starknet Sepolia payment (fixtures/x402-starknet-sepolia-…).
// Every payment built here is signed with a throwaway key made in the test, and checked as the wall and the facilitator check it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { verifyTypedData, parseTransaction, recoverTransactionAddress, recoverMessageAddress, decodeFunctionData, parseAbi } from 'viem';
import { getUserOperationHash } from 'viem/account-abstraction';
import { ec, typedData as snTypedData } from 'starknet';
import { NETWORKS, networkOf, ecosystem, pay, header, PLAN_SCHEMA } from '../src/chains/index.mjs';
import { termsOf } from '../src/chains/terms.mjs';
import { deadlineMarker, nonceKeyOf, userOpHashOf, EOA_GAS_CAP } from '../src/chains/incentiv.mjs';
import { verdictOf } from '../src/chains/proof.mjs';
import { TEXT } from '../src/chains/text.mjs';
import { main } from '../src/main.mjs';
import { keyOfUrl, sink } from './fixture-layer.mjs';

const LIVE = JSON.parse(readFileSync(new URL('./fixtures/chains-live.json', import.meta.url), 'utf8'));
const SN = JSON.parse(readFileSync(new URL('./fixtures/x402-starknet-sepolia-2026-12-01.json', import.meta.url), 'utf8'));
const TABLE = JSON.parse(readFileSync(new URL('../vendor/resale/core/coord-lang/chain-kinds.json', import.meta.url), 'utf8'));
const WALL = LIVE.responses[`GET https://coord.taifoon.dev/v1/x402/class/${LIVE.wall}`].json;
const NOW_S = 1_796_150_000;
const replay = (over = {}) => async (url, init) => {
  const hit = over[keyOfUrl(url, init)] ?? LIVE.responses[keyOfUrl(url, init)];
  return new Response(JSON.stringify(hit?.json ?? { ok: false, code: 'unrecorded' }), { status: hit?.status ?? 599 });
};
const eco = (verb, over) => ecosystem(verb, { fetch: replay(over), now: () => NOW_S * 1000 });
const fromHeader = (h) => JSON.parse(Buffer.from(h, 'base64').toString('utf8'));
const verbOfCaip2 = (caip2) => NETWORKS.find((n) => n.caip2 === caip2).verb;
const AVAX = verbOfCaip2(Object.keys(TABLE.chains).find((c) => TABLE.chains[c].name.startsWith('Avalanche')));

test('every non-devnet EVM and Starknet row of the chain table is a network, with the chain its blocks are proven under', () => {
  const want = Object.entries(TABLE.chains).filter(([, r]) => !r.devnet && (r.family === 'evm' || r.family === 'starknet'));
  assert.equal(NETWORKS.length, want.length);
  for (const [caip2, r] of want) {
    const n = networkOf(caip2);
    assert.equal(networkOf(n.verb), n);
    assert.equal(n.proof_chain, r.family === 'evm' ? Number(r.key) : r.starknet.spinner_id);
  }
  for (const run of LIVE.runs) assert.ok(networkOf(run.network), `${run.network} is a row of the table`);
  assert.equal(networkOf('no-such-chain'), null);
});

test('quote: each network reads its own accepts and facilitators from the recorded 402; one the wall does not take is named with what it takes', async () => {
  for (const run of LIVE.runs) {
    const n = networkOf(run.network);
    const t = await eco(run.network).quote({ wall: LIVE.wall });
    const own = WALL.x402.accepts.filter((a) => a.network === n.caip2);
    if (!own.length) { assert.deepEqual([t.ok, t.reason], [false, 'network_not_offered']); assert.ok(t.offered.length > 0); continue; }
    assert.equal(t.ok, true);
    assert.deepEqual(t.accepts.map((a) => [a.scheme, a.asset, a.amount, a.pay_to]), own.map((a) => [a.scheme, a.asset, a.amount, a.payTo]));
    assert.deepEqual(t.facilitators, WALL.x402.facilitator_choice?.networks?.[n.caip2] ?? []);
  }
  assert.equal(termsOf(networkOf(AVAX), 200, { ok: true }).reason, 'no_terms');
});

const account = () => privateKeyToAccount(generatePrivateKey());

test('pay on every exact EVM network of the wall: EIP-3009 typed data a throwaway key signs and that verifies, the cheapest facilitator named', async () => {
  const exact = LIVE.runs.map((r) => networkOf(r.network)).filter((n) => n.family === 'evm' && WALL.x402.accepts.some((a) => a.network === n.caip2 && a.scheme === 'exact'));
  assert.ok(exact.length >= 2);
  for (const n of exact) {
    const a = account();
    const plan = await eco(n.verb).pay({ wall: LIVE.wall, from: a.address, input: { address: a.address, chainId: n.chain_id } });
    assert.equal(plan.ok, true, plan.reason);
    assert.equal(plan.schema, PLAN_SCHEMA);
    const acc = WALL.x402.accepts.find((x) => x.network === n.caip2);
    const choices = WALL.x402.facilitator_choice?.networks?.[n.caip2] ?? [];
    const least = choices.length ? choices.reduce((x, y) => (BigInt(y.add_units) < BigInt(x.add_units) ? y : x)) : null;
    assert.equal(plan.typed_data.message.value, String(BigInt(acc.amount) + BigInt(least?.add_units ?? 0)));
    assert.equal(plan.accepted.extra.facilitator, least?.id);
    assert.deepEqual(plan.typed_data.domain, { name: acc.extra.name, version: acc.extra.version, chainId: n.chain_id, verifyingContract: acc.asset });
    const signature = await a.signTypedData(plan.typed_data);
    assert.equal(await verifyTypedData({ ...plan.typed_data, address: a.address, signature }), true);
    const h = header(plan, signature);
    const sent = fromHeader(h.header);
    assert.equal(sent.x402Version, 2);
    assert.deepEqual(sent.payload.authorization, plan.typed_data.message);
    assert.equal(sent.accepted.network, n.caip2);
    assert.deepEqual(h.request.body, { input: { address: a.address, chainId: n.chain_id } });
  }
});

test('pay names the facilitator asked for and pays what it adds; one the 402 does not offer is refused', async () => {
  const choices = WALL.x402.facilitator_choice.networks[networkOf(AVAX).caip2];
  const dear = choices.reduce((x, y) => (BigInt(y.add_units) > BigInt(x.add_units) ? y : x));
  const a = account();
  const plan = await eco(AVAX).pay({ wall: LIVE.wall, from: a.address, facilitator: dear.id });
  const acc = WALL.x402.accepts.find((x) => x.network === networkOf(AVAX).caip2);
  assert.equal(plan.accepted.amount, String(BigInt(acc.amount) + BigInt(dear.add_units)));
  assert.equal(plan.accepted.extra.facilitator, dear.id);
  assert.equal((await eco(AVAX).pay({ wall: LIVE.wall, from: a.address, facilitator: 'nobody' })).reason, 'facilitator_not_offered');
  assert.equal((await eco(AVAX).pay({ wall: LIVE.wall })).reason, 'from_required');
});

const inc = NETWORKS.find((n) => WALL.x402.accepts.some((a) => a.network === n.caip2 && a.scheme.startsWith(`${n.verb}-`)));
const incAccept = (scheme) => WALL.x402.accepts.find((a) => a.network === inc.caip2 && a.scheme === scheme);

test('incentiv-eoa-tx: the unsigned transaction, signed by a throwaway key, passes the checks of SPEC.md 3.3 and 3.4', async () => {
  const a = account();
  const scheme = WALL.x402.accepts.find((x) => x.network === inc.caip2 && x.extra && !x.extra.entryPoint).scheme;
  const chain = { nonce: 7n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_000_000n };
  const plan = await pay(inc, { wall: LIVE.wall, from: a.address, scheme, chain, nowS: NOW_S }, { get: (p) => replay()(`https://coord.taifoon.dev${p}`).then(async (r) => ({ status: r.status, json: await r.json() })), fetch: replay() });
  assert.equal(plan.ok, true, plan.reason);
  const t = plan.transaction;
  const raw = await a.signTransaction({ type: 'eip1559', chainId: Number(t.chainId), nonce: Number(t.nonce), to: t.to, value: 0n, data: t.data, gas: BigInt(t.gas),
    maxFeePerGas: BigInt(t.maxFeePerGas), maxPriorityFeePerGas: BigInt(t.maxPriorityFeePerGas), accessList: t.accessList });
  const tx = parseTransaction(raw);
  const acc = incAccept(scheme);
  assert.equal(tx.type, 'eip1559');
  assert.equal(tx.chainId, inc.chain_id);
  assert.equal(tx.to.toLowerCase(), acc.asset.toLowerCase());
  assert.equal(tx.value ?? 0n, 0n);
  assert.ok(tx.gas <= EOA_GAS_CAP);
  assert.equal(tx.accessList.length, 1);
  assert.equal(tx.accessList[0].address.toLowerCase(), deadlineMarker(plan.valid_until).toLowerCase());
  assert.equal(plan.valid_until, NOW_S + Math.min(acc.maxTimeoutSeconds, 300));
  const call = decodeFunctionData({ abi: parseAbi(['function transfer(address to, uint256 amount)']), data: tx.data });
  assert.deepEqual([call.args[0].toLowerCase(), call.args[1]], [acc.payTo.toLowerCase(), BigInt(acc.amount)]);
  assert.equal(await recoverTransactionAddress({ serializedTransaction: raw }), a.address);
  const sent = fromHeader(header(plan, raw).header);
  assert.deepEqual([sent.accepted.scheme, sent.payload.signedTransaction], [scheme, raw]);
});

test('incentiv-userop: callData, nonce lane and userOpHash match the ERC-4337 v0.7 rules; the owner signs the hash (EIP-191)', async () => {
  const owner = account();
  const acc = WALL.x402.accepts.find((x) => x.network === inc.caip2 && x.extra?.entryPoint);
  const sender = privateKeyToAccount(generatePrivateKey()).address;
  const plan = await pay(inc, { wall: LIVE.wall, from: sender, scheme: acc.scheme, chain: { nonce: 0n }, nonce: `0x${'ab'.repeat(32)}`, nowS: NOW_S },
    { get: (p) => replay()(`https://coord.taifoon.dev${p}`).then(async (r) => ({ status: r.status, json: await r.json() })), fetch: replay() });
  assert.equal(plan.ok, true, plan.reason);
  const batch = decodeFunctionData({ abi: parseAbi(['function executeBatch(address[] dest, uint256[] value, bytes[] func)']), data: plan.user_operation.callData });
  const inner = decodeFunctionData({ abi: parseAbi(['function transfer(address to, uint256 amount)']), data: batch.args[2][0] });
  assert.deepEqual([batch.args[0][0].toLowerCase(), batch.args[1][0], inner.args[0].toLowerCase(), inner.args[1]], [acc.asset.toLowerCase(), 0n, acc.payTo.toLowerCase(), BigInt(acc.amount)]);
  const key = nonceKeyOf(plan.payment_id, plan.valid_until);
  assert.equal(key >> 192n, 0n);
  const op = { ...plan.user_operation, nonce: `0x${(key << 64n).toString(16)}`, callGasLimit: '0x30000', verificationGasLimit: '0x40000', preVerificationGas: '0xc350', maxFeePerGas: '0x3b9aca00', maxPriorityFeePerGas: '0xf4240' };
  const big = Object.fromEntries(Object.entries(op).map(([k, v]) => [k, /Limit|Gas$|nonce/.test(k) ? BigInt(v) : v]));
  const hash = userOpHashOf(op, plan.entry_point, inc.chain_id);
  assert.equal(hash, getUserOperationHash({ chainId: inc.chain_id, entryPointAddress: plan.entry_point, entryPointVersion: '0.7', userOperation: { ...big, signature: '0x' } }));
  const signature = await owner.signMessage({ message: { raw: hash } });
  assert.equal(await recoverMessageAddress({ message: { raw: hash }, signature }), owner.address);
  const sent = fromHeader(header(plan, { ...op, signature }).header);
  assert.deepEqual([sent.payload.userOpHash, sent.payload.paymentId, sent.payload.validUntil], [hash, plan.payment_id, plan.valid_until]);
});

test('starknet: the typed data built from the recorded accept is the one a real Sepolia payment signed; a throwaway Stark key signs it', async () => {
  const acc = SN.envelope.accepted; const rec = SN.envelope.payload;
  const sepolia = { ...networkOf('starknet'), caip2: acc.network };
  const body = { x402: { x402Version: 2, resource: SN.envelope.resource, accepts: [acc] } };
  const get = async () => ({ status: 402, json: body });
  const plan = await pay(sepolia, { wall: 'market.price', from: rec.from, nonce: rec.outsideExecution.typedData.message.Nonce, nowS: SN.signed_at }, { get });
  assert.equal(plan.ok, true, plan.reason);
  assert.deepEqual(plan.typed_data, rec.outsideExecution.typedData);
  const pk = `0x${Buffer.from(generatePrivateKey().slice(2), 'hex').toString('hex').slice(0, 62)}`;
  const hash = snTypedData.getMessageHash(plan.typed_data, rec.from);
  const sig = ec.starkCurve.sign(hash, pk);
  assert.equal(ec.starkCurve.verify(sig, hash, ec.starkCurve.getPublicKey(pk)), true);
  const sent = fromHeader(header(plan, [`0x${sig.r.toString(16)}`, `0x${sig.s.toString(16)}`]).header);
  assert.deepEqual(Object.keys(sent.payload), Object.keys(rec));
  assert.deepEqual(sent.payload.outsideExecution.typedData, rec.outsideExecution.typedData);
  assert.deepEqual([sent.accepted, sent.resource], [acc, SN.envelope.resource]);
  assert.equal(header(plan, 'not felts').reason, 'bad_signature');
});

test('prove: the recorded proof of each block matches the chain’s own block hash; a different hash is named, a missing proof too', async () => {
  for (const run of LIVE.runs) {
    const r = await eco(run.network).prove(run.block);
    assert.deepEqual([r.ok, r.state, r.block], [true, 'matches', run.block], `${run.network} ${run.block}`);
  }
  assert.equal(verdictOf({ block_hash: '0x01' }, `0x${'0'.repeat(63)}2`).state, 'differs');
  assert.equal(verdictOf({ block_hash: '0x1' }, `0x${'0'.repeat(63)}1`).state, 'matches');
  assert.equal(verdictOf({ ok: true, proven: false, proof_unavailable: { reason: 'r' } }, null).state, 'no_proof');
  assert.equal((await eco(AVAX).prove('latest')).state, 'bad_block');
});

test('the CLI: taifoon <network> quote | prove answer from the same libraries; pay prints an unsigned plan; no key is read', async () => {
  const home = mkdtempSync(join(tmpdir(), 'taifoon-chain-'));
  const run = async (argv) => { const out = sink(); const err = sink(); const code = await main(argv, { out, err, env: { TAIFOON_HOME: home }, fetch: replay(), now: () => NOW_S * 1000, noShell: true }); return { code, out: out.text(), err: err.text() }; };
  for (const r of LIVE.runs) {
    const q = await run([r.network, 'quote', LIVE.wall, '--json']);
    assert.equal(q.code, r.quote, `${r.network} quote`);
    const p = await run([r.network, 'prove', String(r.block), '--json']);
    assert.deepEqual([p.code, JSON.parse(p.out).state], [0, 'matches']);
  }
  const a = account();
  const p = await run(['chain', 'pay', AVAX, '--from', a.address, '--wall', LIVE.wall, '--json']);
  assert.equal(p.code, 0);
  assert.deepEqual([JSON.parse(p.out).unsigned, JSON.parse(p.out).sign], [true, 'eth_signTypedData_v4']);
  assert.equal((await run(['chain', 'quote', 'no-such-chain'])).code, 2);
  assert.equal((await run([AVAX, 'pay'])).code, 2);
});

test('text: every reason the libraries return has its words, and every line of the text source is used', () => {
  const dir = new URL('../src/chains/', import.meta.url);
  const code = ['index.mjs', 'terms.mjs', 'evm.mjs', 'incentiv.mjs', 'starknet.mjs', 'proof.mjs'].map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n')
    + readFileSync(new URL('../src/commands/chain.mjs', import.meta.url), 'utf8');
  const reasons = new Set([...code.matchAll(/(?:reason|state): '([a-z_]+)'/g)].map((m) => m[1]).filter((r) => !['matches', 'differs'].includes(r)));
  for (const r of reasons) assert.ok(TEXT.reasons[r], `reason ${r} has its words`);
  for (const r of Object.keys(TEXT.reasons)) assert.ok(reasons.has(r), `text reason ${r} is returned somewhere`);
  for (const k of Object.keys(TEXT.lines)) assert.ok(code.includes(`'${k}'`), `line ${k} is used`);
});
