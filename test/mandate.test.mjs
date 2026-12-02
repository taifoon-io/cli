// _MANDATE_v1_ on the client: the create plan is coord's grant (its typed data carries the grant vector's terms), the wallet's signature
// is folded in only as the grant the server verifies, and show, receipts, pay and revoke each make the one call of their op, with the key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/main.mjs';
import { CREATE_PLAN_SCHEMA, MANDATE, createBodyOf, createPlanOf, grantTypedData, httpOf, newId } from '../src/mandate.mjs';
import { sink } from './fixture-layer.mjs';

const BASE = 'https://coord.test';
const KEY = 'tfr_' + 'K'.repeat(32);
const V = MANDATE.grant.vector.terms;
const NOW = Date.parse('2026-12-01T00:00:00Z');
const SIG = '0x' + 'c'.repeat(130);
const WALLET = '0x' + 'a1'.repeat(20);
const dir = () => mkdtempSync(join(tmpdir(), 'taifoon-mandate-'));
const allowanceOf = (o = {}) => ({ tenant: V.tenant, key: V.key, amount_units: V.amount_units, purchases: V.purchases, expires_at: V.expires_at, funding: 'allowance', rails: V.rails, wallet: WALLET, chain: V.chain, ...o });

async function run(argv, { key = KEY, routes = {} } = {}) {
  const out = sink(); const err = sink(); const seen = [];
  const fetch = async (url, init = {}) => {
    const path = url.replace(BASE, ''); const method = init.method ?? 'GET';
    seen.push({ method, path, key: init.headers?.['x-api-key'] ?? null, body: init.body ? JSON.parse(init.body) : null });
    for (const [re, [status, body]] of Object.entries(routes)) if (new RegExp(re).test(`${method} ${path}`)) return new Response(JSON.stringify(body), { status });
    return new Response(JSON.stringify({ ok: false, code: 'not_found' }), { status: 404 });
  };
  const code = await main([...argv, '--layer', BASE], { out, err, fetch, sleep: async () => {}, now: () => NOW, exec: () => ({ status: 44, stdout: '', stderr: '' }), env: { TAIFOON_HOME: dir(), ...(key ? { TAIFOON_API_KEY: key } : {}) } });
  return { code, out: out.text(), err: err.text(), seen };
}

test('the grant typed data is coord\'s: the vector\'s terms are its message, its chain the domain\'s chainId', () => {
  const td = grantTypedData(V);
  const g = MANDATE.grant;
  assert.equal(td.primaryType, g.primary_type);
  assert.deepEqual(td.domain, { name: g.domain.name, version: g.domain.version, chainId: V.chain });
  assert.deepEqual(td.types[g.primary_type], g.types[g.primary_type]);
  assert.deepEqual(Object.keys(td.message), g.types[g.primary_type].map((f) => f.name));
  assert.deepEqual(td.message, V);
});

test('create plan: an allowance carries the body and the unsigned grant of exactly its terms; a card balance carries no wallet', () => {
  const a = createPlanOf(allowanceOf(), { now: NOW, id: V.id });
  assert.equal(a.ok, true);
  assert.equal(a.plan.schema, CREATE_PLAN_SCHEMA);
  assert.equal(a.plan.unsigned, true);
  assert.equal(a.plan.op, MANDATE.ops.create);
  assert.deepEqual(a.plan.body, { id: V.id, key: V.key, amount_units: V.amount_units, purchases: V.purchases, expires_at: V.expires_at, funding: 'allowance', rails: V.rails, wallet: WALLET });
  assert.deepEqual(a.plan.typed_data.message, V);
  const c = createPlanOf({ key: V.key, amount_units: 5, purchases: 1, expires_at: V.expires_at, funding: 'card-balance' }, { now: NOW, id: V.id });
  assert.equal(c.ok, true);
  assert.deepEqual(c.plan.body.rails, MANDATE.funding['card-balance']);
  assert.equal(c.plan.body.wallet, undefined);
  assert.equal(c.plan.typed_data, undefined);
});

test('create plan refuses what the server would, naming the field', () => {
  const card = MANDATE.funding['card-balance'][0];
  for (const [o, code, field] of [
    [{ key: 'k' }, 'bad_param', 'key'], [{ amount_units: 0 }, 'bad_param', 'amount_units'], [{ purchases: 1.5 }, 'bad_param', 'purchases'],
    [{ expires_at: '2026-11-30T00:00:00Z' }, 'bad_param', 'expires_at'], [{ funding: 'cash' }, 'bad_param', 'funding'],
    [{ rails: [card] }, 'rail_unknown', 'rails'], [{ rails: [] }, 'bad_param', 'rails'], [{ wallet: '0x1' }, 'bad_param', 'wallet'],
    [{ chain: 1 }, 'bad_param', 'chain'], [{ tenant: null }, 'bad_param', 'tenant']])
    assert.deepEqual(createPlanOf(allowanceOf(o), { now: NOW, id: V.id }), { ok: false, code, field }, field);
  assert.equal(createPlanOf(allowanceOf(), { now: NOW, id: 'mnd_1' }).field, 'id');
});

test('the signature is folded in as the grant only: its signer the plan\'s wallet, its chain the domain\'s', () => {
  const { plan } = createPlanOf(allowanceOf(), { now: NOW, id: V.id });
  const b = createBodyOf(plan, SIG.toUpperCase().replace('0X', '0x'));
  assert.equal(b.ok, true);
  assert.deepEqual(b.body.grant, { signer: WALLET, sig: SIG, chain: V.chain });
  assert.equal(createBodyOf(plan, '0x12').code, 'bad_signature');
  assert.equal(createBodyOf({ schema: 'x' }, SIG).code, 'not_a_create_plan');
  assert.match(newId(), new RegExp(MANDATE.id_pattern));
  assert.equal(newId(Buffer.alloc(8, 0xa1)), 'mnd_a1a1a1a1a1a1a1a1');
});

test('mandate create: reads the key\'s tenant into the grant, writes the plan; --plan --signature answers the body and the call that sends it', async () => {
  const file = join(dir(), 'plan.json');
  const r = await run(['mandate', 'create', '--bind', V.key, '--amount_units', String(V.amount_units), '--purchases', String(V.purchases), '--expires_at', V.expires_at,
    '--funding', 'allowance', '--wallet', WALLET, '--chain', String(V.chain), '--out', file], { routes: { '^GET /v1/tenant/me$': [200, { tenant: { id: V.tenant } }] } });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.seen.map((s) => [s.method, s.path, s.key]), [['GET', '/v1/tenant/me', KEY]]);
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual({ ...plan.typed_data.message, id: V.id }, V);
  const s = await run(['mandate', 'create', '--plan', file, '--signature', SIG, '--json'], { key: null });
  assert.equal(s.code, 0, s.err);
  assert.equal(s.seen.length, 0);
  const j = JSON.parse(s.out);
  assert.deepEqual(j.who, MANDATE.who.create);
  assert.deepEqual(j.body.grant, { signer: WALLET, sig: SIG, chain: V.chain });
  assert.ok(j.send.includes(`'${httpOf('create').path}'`) && j.send.includes(JSON.stringify(j.body)));
  const bad = await run(['mandate', 'create', '--bind', V.key, '--funding', 'allowance'], { key: null });
  assert.equal(bad.code, 2);
});

test('show, receipts, pay and revoke make the one call of their op, with the key; no key, no call', async () => {
  const id = V.id;
  const routes = { [`^GET /v1/mandate/${id}$`]: [200, { ok: true, mandate: { id } }], [`^GET /v1/mandate/${id}/receipts$`]: [200, { ok: true, rows: [] }],
    '^POST /v1/mandate/pay$': [403, { ok: false, verdict: 'over_amount' }], [`^POST /v1/mandate/${id}/revoke$`]: [200, { ok: true, mandate: { id, revoked: true }, holds: [] }] };
  const show = await run(['mandate', 'show', id, '--json'], { routes });
  const rec = await run(['mandate', 'receipts', id, '--json'], { routes });
  const pay = await run(['mandate', 'pay', '--resource', 'https://merchant.test/x', '--json'], { routes });
  const rev = await run(['mandate', 'revoke', id, '--json'], { routes });
  assert.deepEqual([show.code, rec.code, pay.code, rev.code], [0, 0, 1, 0]);
  const calls = [show, rec, pay, rev].map((x) => x.seen.map((s) => [s.method, s.path, s.key]));
  assert.deepEqual(calls, [[['GET', `/v1/mandate/${id}`, KEY]], [['GET', `/v1/mandate/${id}/receipts`, KEY]], [['POST', '/v1/mandate/pay', KEY]], [['POST', `/v1/mandate/${id}/revoke`, KEY]]]);
  assert.deepEqual(pay.seen[0].body, { resource: 'https://merchant.test/x' });
  assert.equal(JSON.parse(pay.out).plan.verdict, 'over_amount');
  const none = await run(['mandate', 'revoke', id], { key: null, routes });
  assert.equal(none.code, 2);
  assert.equal(none.seen.length, 0);
});
