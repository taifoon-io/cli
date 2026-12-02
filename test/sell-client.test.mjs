// The client's sell and buy verbs (list, payout, reseller, listing payee, door) against a fake layer: each makes the one /v1 call of
// its row, never signs, never prints a minted key, and the x402 payment it prepares is the door's own terms, unsigned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/main.mjs';
import { acceptsOf, paymentHeaderOf, paymentPlanOf, termsOf, DOOR_PLAN_SCHEMA } from '../src/door.mjs';
import { keepOf } from '../src/commands/list.mjs';
import { sink } from './fixture-layer.mjs';

const BASE = 'https://coord.test';
const KEY = 'tfr_' + 'K'.repeat(32);
const WALLET = '0x' + '1'.repeat(40);
const PAY_TO = '0x' + '2'.repeat(40);
const ASSET = '0x' + '3'.repeat(40);
const ACCEPT = (network, amount) => ({ scheme: 'exact', network, amount, maxAmountRequired: amount, asset: ASSET, payTo: PAY_TO, maxTimeoutSeconds: 300, resource: `${BASE}/v1/chat/completions/m-1`, extra: { name: 'USD Coin', version: '2' } });
const DOOR_402 = { ok: false, code: 'payment_required', x402: { x402Version: 2, resource: { url: `${BASE}/v1/chat/completions/m-1` }, accepts: [ACCEPT('eip155:10', '1000'), ACCEPT('eip155:20', '900')] }, terms: { price_usdc: 0.001, per: 'request' } };
const dir = () => mkdtempSync(join(tmpdir(), 'taifoon-sell-'));

async function run(argv, { key = null, routes = {} } = {}) {
  const out = sink(); const err = sink(); const seen = [];
  const fetch = async (url, init = {}) => {
    const path = url.replace(BASE, ''); const method = init.method ?? 'GET';
    seen.push({ method, path, key: init.headers?.['x-api-key'] ?? null, body: init.body ? JSON.parse(init.body) : null });
    for (const [re, [status, body]] of Object.entries(routes)) if (new RegExp(re).test(`${method} ${path}`)) return new Response(JSON.stringify(body), { status });
    return new Response(JSON.stringify({ ok: false, error: 'not found' }), { status: 404 });
  };
  const code = await main([...argv, '--layer', BASE], { out, err, fetch, sleep: async () => {}, exec: () => ({ status: 44, stdout: '', stderr: '' }), env: { TAIFOON_HOME: dir(), ...(key ? { TAIFOON_API_KEY: key } : {}) } });
  return { code, out: out.text(), err: err.text(), seen };
}

test('door terms: every exact EVM payment the 402 accepts, in the door’s order; anything but a 402 is no terms', () => {
  const t = termsOf('m-1', 402, DOOR_402);
  assert.equal(t.ok, true);
  assert.deepEqual(t.accepts.map((a) => [a.network, a.chain_id, a.amount, a.pay_to]), [['eip155:10', 10, '1000', PAY_TO], ['eip155:20', 20, '900', PAY_TO]]);
  assert.equal(termsOf('m-1', 200, DOOR_402).ok, false);
  assert.equal(acceptsOf({ x402: { accepts: [{ ...ACCEPT('solana:x', '1') }] } }).length, 0);
});

test('door plan → header: the unsigned EIP-3009 authorization of the accepted payment, and the x402 v2 payment that carries its signature', () => {
  const accepted = DOOR_402.x402.accepts[1];
  const plan = paymentPlanOf({ model: 'm-1', resource: DOOR_402.x402.resource, request: { model: 'm-1' }, accepted, from: WALLET, nowS: 1000, nonce: '0x' + 'a'.repeat(64) });
  assert.equal(plan.ok, true); assert.equal(plan.unsigned, true); assert.equal(plan.schema, DOOR_PLAN_SCHEMA);
  assert.deepEqual(plan.typed_data.domain, { name: 'USD Coin', version: '2', chainId: 20, verifyingContract: ASSET });
  assert.deepEqual(plan.typed_data.message, { from: WALLET, to: PAY_TO, value: '900', validAfter: '0', validBefore: String(1000 + 300 - 10), nonce: '0x' + 'a'.repeat(64) });
  const sig = '0x' + 'b'.repeat(130);
  const h = paymentHeaderOf(plan, sig);
  const payment = JSON.parse(Buffer.from(h.header, 'base64').toString());
  assert.equal(payment.x402Version, 2); assert.deepEqual(payment.accepted, accepted); assert.deepEqual(payment.resource, DOOR_402.x402.resource);
  assert.deepEqual(payment.payload, { signature: sig, authorization: plan.typed_data.message });
  assert.equal(paymentHeaderOf(plan, '0x12').ok, false);
  assert.equal(paymentPlanOf({ accepted, from: 'nobody', nowS: 0, nonce: '0x' + 'a'.repeat(64) }).ok, false);
});

test('door pay: reads the 402 of the exact request with no key, writes the unsigned plan for the named network; door header folds the signature in', async () => {
  const d = dir(); const file = join(d, 'plan.json');
  const r = await run(['door', 'pay', 'm-1', 'hello', '--from', WALLET, '--network', 'eip155:20', '--max_tokens', '64', '--out', file], { key: KEY, routes: { '^POST /v1/chat/completions/m-1$': [402, DOOR_402] } });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.seen.length, 1); assert.equal(r.seen[0].key, null);
  assert.deepEqual(r.seen[0].body, { model: 'm-1', messages: [{ role: 'user', content: 'hello' }], max_tokens: 64 });
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(plan.network, 'eip155:20'); assert.equal(plan.typed_data.message.value, '900'); assert.equal(plan.typed_data.message.from, WALLET);
  const h = await run(['door', 'header', '--plan', file, '--signature', '0x' + 'c'.repeat(130), '--json']);
  assert.equal(h.code, 0, h.err); assert.equal(h.seen.length, 0);
  const o = JSON.parse(h.out); assert.equal(JSON.parse(Buffer.from(o.header, 'base64').toString()).payload.signature, '0x' + 'c'.repeat(130));
  assert.deepEqual(o.body, plan.request);
});

test('list keep: asks again only for the failed markets, shows the approval link, and posts nothing when none failed', async () => {
  const step = (markets) => ({ ok: true, list: { id: 'ls_1', status: 'live', agent: { ref: '1:2' }, listing: null, markets } });
  const markets = { 'm-a': { state: 'listed', keep: { state: 'live' } }, 'm-b': { state: 'failed', why: 'x' }, 'm-c': { state: 'held', approval: { url: 'https://approve.test/1' } } };
  assert.deepEqual(keepOf(step(markets).list).again, ['m-b']);
  assert.deepEqual(keepOf(step(markets).list).links.map((l) => l.market), ['m-c']);
  const r = await run(['list', 'keep', 'ls_1', '--json'], { key: KEY, routes: { '^GET /v1/list/ls_1$': [200, step(markets)], '^POST /v1/list$': [202, { ok: true, list: { id: 'ls_1' } }] } });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.seen.map((s) => `${s.method} ${s.path}`), ['GET /v1/list/ls_1', 'POST /v1/list']);
  assert.deepEqual(r.seen[1].body, { agent: '1:2', markets: ['m-b'] });
  const quiet = await run(['list', 'keep', 'ls_1', '--json'], { key: KEY, routes: { '^GET /v1/list/ls_1$': [200, step({ 'm-a': { state: 'listed' } })] } });
  assert.equal(quiet.code, 0); assert.equal(quiet.seen.length, 1);
});

test('list <agent>: one POST /v1/list with the markets the caller named; without a key nothing is sent', async () => {
  const r = await run(['list', '1:2', '--markets', 'm-a,m-b', '--json'], { key: KEY, routes: { '^POST /v1/list$': [202, { ok: true, list: { id: 'ls_1', markets: {} } }] } });
  assert.equal(r.code, 0, r.err); assert.deepEqual(r.seen[0].body, { agent: '1:2', markets: ['m-a', 'm-b'] }); assert.equal(r.seen[0].key, KEY);
  const none = await run(['list', '1:2']);
  assert.equal(none.code, 2); assert.equal(none.seen.length, 0);
});

test('reseller child: the minted key goes to a file of mode 600 and is never printed', async () => {
  const d = dir(); const file = join(d, 'child.key'); const minted = 'tfr_free_' + 'Z'.repeat(32);
  const r = await run(['reseller', 'child', '--label', 'b1', '--cap_usdc', '5', '--out', file, '--json'], { key: KEY, routes: { '^POST /v1/access/reseller/children$': [201, { ok: true, key_id: 'ck_1', key: minted, prefix: 'tfr_free_Z', cap_usdc: 5 }] } });
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(file, 'utf8').trim(), minted); assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!r.out.includes(minted) && !r.err.includes(minted));
  assert.deepEqual(r.seen[0].body, { label: 'b1', cap_usdc: 5 });
});

test('payout claim and listing payee set: one POST each with the caller’s fields; the claim needs no key', async () => {
  const c = await run(['payout', 'claim', '--venue', 'v-1', '--seller', 's-1', '--pay_to', WALLET, '--json'], { routes: { '^POST /v1/claims/custody$': [200, { ok: true, challenge: { token: 't', nonce: 'n', places: [] } }] } });
  assert.equal(c.code, 0, c.err); assert.deepEqual(c.seen[0].body, { venue: 'v-1', seller: 's-1', pay_to: WALLET }); assert.equal(c.seen[0].key, null);
  const d = dir(); const f = join(d, 'reg.json'); writeFileSync(f, JSON.stringify({ registration: { agent_id: '1', sig: '0x' } }));
  const p = await run(['listing', 'payee', 'set', 'al_1', '--file', f, '--json'], { key: KEY, routes: { '^POST /v1/agent-listings/al_1/payee$': [200, { ok: true, payee: { payee: WALLET } }] } });
  assert.equal(p.code, 0, p.err); assert.deepEqual(p.seen[0].body, { registration: { agent_id: '1', sig: '0x' } });
  const read = await run(['listing', 'payee', 'al_1', '--json'], { key: KEY, routes: { '^GET /v1/agent-listings/al_1/payee$': [200, { ok: true, typed_data: {} }] } });
  assert.equal(read.code, 0, read.err); assert.equal(read.seen[0].method, 'GET'); assert.equal(read.seen[0].key, KEY);
});

test('door pay <door url>: a listed seller’s own door, read with no key; a GET door takes the input as its query; door header sends that request', async () => {
  const door = 'https://seller.test/x402/tx-proof';
  const tx = '0x' + 'd'.repeat(64);
  const sellerAccept = { ...ACCEPT('eip155:8453', '2040'), resource: door };
  const door402 = { x402Version: 2, error: 'payment_required', resource: { url: door }, accepts: [sellerAccept],
    extensions: { bazaar: { info: { input: { type: 'http', method: 'GET', queryParams: { chain: '8453', tx } } } } } };
  const d = dir(); const file = join(d, 'plan.json');
  const routes = { [`^GET ${door.replace(/[.?]/g, '\\$&')}$`]: [402, door402], [`^GET ${door.replace(/[.?]/g, '\\$&')}\\?chain=8453&tx=${tx}$`]: [402, door402] };
  const r = await run(['door', 'pay', door, JSON.stringify({ chain: '8453', tx }), '--from', WALLET, '--out', file], { key: KEY, routes });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.seen.map((s) => [s.method, s.path, s.key]), [['GET', door, null], ['GET', `${door}?chain=8453&tx=${tx}`, null]]);
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(plan.model, null); assert.deepEqual(plan.http, { method: 'GET', url: `${door}?chain=8453&tx=${tx}` });
  assert.equal(plan.network, 'eip155:8453'); assert.equal(plan.typed_data.message.to, PAY_TO); assert.equal(plan.typed_data.message.value, '2040');
  assert.deepEqual(plan.resource, { url: door });
  const h = await run(['door', 'header', '--plan', file, '--signature', '0x' + 'c'.repeat(130), '--json']);
  assert.equal(h.code, 0, h.err); assert.equal(h.seen.length, 0);
  const o = JSON.parse(h.out); assert.equal(o.method, 'GET'); assert.equal(o.url, `${door}?chain=8453&tx=${tx}`); assert.equal(o.body, null);
  const bad = await run(['door', 'pay', door, 'not json', '--from', WALLET], { key: KEY, routes });
  assert.equal(bad.code, 2); assert.equal(bad.seen.length, 0);
});

test('door terms <door url>: the seller door’s own 402, its method from the 402, and the key never leaves the layer', async () => {
  const door = 'https://seller.test/x402/log-proof';
  const door402 = { x402Version: 2, resource: { url: door }, accepts: [{ ...ACCEPT('eip155:8453', '2040'), resource: door }],
    extensions: { bazaar: { info: { input: { type: 'http', method: 'GET' } } } } };
  const r = await run(['door', 'terms', door, '--json'], { key: KEY, routes: { [`^GET ${door.replace(/[.?]/g, '\\$&')}$`]: [402, door402] } });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.seen.map((s) => [s.method, s.path, s.key]), [['GET', door, null]]);
  const o = JSON.parse(r.out); const t = o.body ?? o;
  assert.equal(t.method, 'GET'); assert.deepEqual(t.accepts.map((a) => [a.network, a.amount, a.pay_to]), [['eip155:8453', '2040', PAY_TO]]);
});
