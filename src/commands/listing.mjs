// taifoon listing — _LISTING_WALK_CLI_v1_ (owner 2026-11-19: "whatever is possible via the web after being authorized should be possible via
// the CLI: all the venues, actual listing, revenue searches, dealmaking, and compatibility with the UI"). The Studio's listing path, verb
// for verb: the same /v1 ops the pages call, so a step that works on the page works here and the other way round.
//   listing check --agent 8453:1234 | --card_url <url>     the bring screen's check: what is in place, what is missing (reads only)
//   listing markets <agent|card> [--classes a,b]           where that kind of work would earn, ranked (the bring screen's markets)
//   listing venues <listing id>                            a listing's venues and prices
//   listing preview --code <code>                          what an adoption code would move (reads only; your key)
//   listing show <al_…>                                    your own agent listing: state, claim, the row it lists
//   listing agreements · listing sales                     your contracts and your sales (your key)
//   listing draft --file <json>                            POST /v1/agent-listings (your key): a draft, nothing is live
//   listing publish <al_…>                                 one probe per class; live when it passes
//   listing adopt --code <code> --yes                      take a listing over with its code, once
//   listing claim --file <json>                            claim a listing your card already serves
//   listing cycle [--limit n] [--out file]                 the walk over the newest hireable agents, folded to one record (the repeatable cycle)
//   listing walk <agent|card> [--classes a,b] [--need "…"] [--out file]
//                                                          the whole path in one run, reads only, each step with the Studio page that shows
//                                                          the same thing; writes the evidence of the run (a file genie and CI can read)
// The reads and the check are also MCP tools (the capability table); draft, publish, adopt and claim are CLI only.
import { writeFileSync } from 'node:fs';
import { genericCommand, withGeneric } from './index.mjs';
import { answer, fileBody, flag, needKey, usageOf } from '../act.mjs';

export const WALK_SCHEMA = 'taifoon.listing.walk.v1';
const SITE = 'https://www.taifoon.io';
const isId = (s) => /^\d+:\d+$/.test(String(s ?? ''));
/** the Studio page that shows the same thing as a step (the UI and the CLI are one path) */
export const pageOf = {
  agent: (who) => (isId(who) ? `${SITE}/studio/agents/${encodeURIComponent(who)}` : null),
  bring: (who, classes) => { const q = new URLSearchParams(); if (who && who !== 'card') q.set('agent', who); if (classes?.length) q.set('classes', classes.join(',')); const s = q.toString(); return `${SITE}/onboard${s ? `?${s}` : ''}`; },
  adopt: () => `${SITE}/studio?tab=adopt`,
  hire: (who) => (isId(who) ? `${SITE}/studio/hire?seller=${encodeURIComponent(who)}` : `${SITE}/studio/hire`),
};

const usdWk = (v) => (typeof v === 'number' && v > 0 ? `about $${v >= 100 ? Math.round(v).toLocaleString('en-US') : v >= 1 ? v.toFixed(0) : v.toFixed(2)} a week` : null);
/** the suggestion's rows as the bring screen ranks them: a market the layer keeps listed first, then by what the work would earn. Pure.
 *  (The page also counts the cohort's own listings per market, which only the site holds; a market that reads `soon` here may read open there.) */
export function marketsOf(body) {
  const rows = Array.isArray(body?.rows) ? body.rows : []; const seen = new Set(); const out = [];
  for (const r of rows) {
    const id = String(r?.venue ?? ''); if (!id || seen.has(id)) continue; seen.add(id);
    const st = String(r?.keep?.state ?? '');
    out.push({ venue: id, name: [r.market, r.network].filter((x) => typeof x === 'string' && x).join(' · ') || id, way: st === 'kept' ? 'open' : st === 'held' ? 'needs' : 'soon',
      usd_wk: typeof r.expected_usd_wk === 'number' && r.expected_usd_wk > 0 ? r.expected_usd_wk : null, class: r.class ?? null });
  }
  const ORDER = ['open', 'soon', 'needs'];
  return out.sort((a, b) => ORDER.indexOf(a.way) - ORDER.indexOf(b.way) || (b.usd_wk ?? 0) - (a.usd_wk ?? 0));
}
/** the check's answer, folded to what the walk needs. Pure. */
export function checkOf(body) {
  // the same fold as the bring screen (the web's adopt-entry checkedOf): a gate is in place when nothing in it needs a fix or is missing
  const gates = Object.entries(body?.gates ?? {}).map(([id, g]) => ({ id, ok: !(g?.fix || g?.missing) }));
  const t = body?.totals ?? {}; const cls = body?.spec?.classes;
  const classes = Array.isArray(cls) ? cls.map((c) => (typeof c === 'string' ? c : String(c?.id ?? ''))).filter(Boolean).slice(0, 8) : [];
  const name = body?.spec?.identity?.name;
  return { of: gates.length || (t.ok ?? 0) + (t.fix ?? 0) + (t.missing ?? 0), ok: gates.filter((g) => g.ok).length, classes, name: typeof name === 'string' ? name : null, ready: body?.ready === true,
    blocking: Array.isArray(body?.blocking) ? body.blocking.map(String).slice(0, 8) : [] };
}

/** the walk: every step of the Studio's path for one agent, reads only. `ctx.call` makes the calls; returns the evidence. */
export async function walk(ctx, who, { classes = [], need = null } = {}) {
  const steps = []; const t0 = ctx.now();
  const step = async (id, words, page, op, run) => {
    const s = { id, words, op, page, ok: false, status: null, ms: null, finding: null, next: null };
    try { Object.assign(s, await run(s)); } catch (e) { s.finding = `the step failed: ${e?.message ?? e}`; }
    // a step the layer refused for lack of allowance was not checked: it is not a dead end of the path, and is never counted as one
    if (!s.ok && s.status === 402) { s.unchecked = true; s.next = s.next ?? 'taifoon login --free'; }
    steps.push(s); return s;
  };
  const known = isId(who);
  let kinds = classes;
  await step('check', 'check the agent', pageOf.bring(who, classes), 'POST /v1/onboard/spec/check', async () => {
    const r = await ctx.call('/v1/onboard/spec/check', { body: known ? { agent: who } : { card_url: who }, quiet: true });
    if (!r.ok) return { status: r.status, ms: r.ms, finding: r.json?.error ?? r.error ?? 'the check did not answer', next: r.status === 402 ? 'taifoon login --free' : null };
    const c = checkOf(r.json); if (c.classes.length) kinds = c.classes;
    return { ok: true, status: r.status, ms: r.ms, next: c.blocking.length ? `fix first: ${c.blocking[0]}` : null, finding: `${c.ok} of ${c.of} in place${c.classes.length ? `; kinds of work: ${c.classes.join(', ')}` : '; it names no kind of work we can check'}`, data: c };
  });
  await step('markets', 'where it would earn', pageOf.bring(who, kinds), 'GET /v1/agents/:id/listings/suggest', async () => {
    const read = (id, k) => ctx.call(`/v1/agents/${encodeURIComponent(id)}/listings/suggest${k.length ? `?classes=${encodeURIComponent(k.join(','))}` : ''}`, { key: false, quiet: true });
    let r = known ? await read(who, []) : null;
    // an id the suggestion does not know answers 404: then by its kinds of work (the page does the same)
    if ((!r || !r.ok) && kinds.length) r = await read('card', kinds);
    if (!r || !r.ok) return { status: r?.status ?? null, ms: r?.ms ?? null, finding: kinds.length ? (r?.json?.error ?? 'the markets did not answer') : 'no kind of work is known for it, so no market can be ranked', next: kinds.length ? null : `taifoon listing walk ${who} --classes <class>` };
    const m = marketsOf(r.json); const best = m.find((x) => x.way === 'open') ?? null;
    return { ok: m.length > 0, status: r.status, ms: r.ms, data: m,
      finding: m.length ? `${m.length} markets; ${m.filter((x) => x.way === 'open').length} open today${best ? `; best first: ${best.name}${usdWk(best.usd_wk) ? ` (${usdWk(best.usd_wk)})` : ''}` : ''}` : 'no market carries this kind of work yet' };
  });
  if (known) await step('standing', 'where it stands', pageOf.agent(who), 'GET /v1/agents/:chain/:id/readiness', async () => {
    const [chain, id] = who.split(':');
    const r = await ctx.call(`/v1/agents/${chain}/${id}/readiness`, { key: false, quiet: true });
    if (!r.ok) return { status: r.status, ms: r.ms, finding: r.json?.error ?? r.error ?? 'its readiness did not answer' };
    const j = r.json ?? {}; const stepsOf = Array.isArray(j.steps) ? j.steps : [];
    return { ok: true, status: r.status, ms: r.ms, finding: stepsOf.length ? `${stepsOf.filter((x) => x?.ok === true || x?.state === 'ok' || x?.done === true).length} of ${stepsOf.length} readiness steps done` : (j.verdict ?? j.state ?? 'read') };
  });
  if (need) await step('quote', 'what a first job would cost', pageOf.hire(who), 'POST /v1/demands { dry_run }', async () => {
    if (!ctx.key()) return { finding: 'a quote is asked with your key', next: 'taifoon login --free' };
    const r = await ctx.call('/v1/demands', { body: { need, dry_run: true, ...(known ? { agent: who } : {}) }, quiet: true });
    if (!r.ok) return { status: r.status, ms: r.ms, finding: r.json?.error ?? r.error ?? 'the quote did not answer', next: r.json?.next_step?.action ?? null };
    const j = r.json ?? {}; const m = j.match ?? j.quote ?? {};
    return { ok: true, status: r.status, ms: r.ms, finding: `matched ${m.seller?.name ?? m.seller ?? 'a seller'}${m.price_usd != null ? ` at $${m.price_usd}` : ''}; nothing was hired` };
  });
  const dead = steps.filter((s) => !s.ok && !s.unchecked); const un = steps.filter((s) => s.unchecked);
  return { schema: WALK_SCHEMA, agent: who, classes: kinds, layer: ctx.base, at: new Date(ctx.now()).toISOString(), ms: ctx.now() - t0, ok: dead.length === 0 && un.length === 0, dead_ends: dead.map((s) => s.id), unchecked: un.map((s) => s.id), steps };
}

export const CYCLE_SCHEMA = 'taifoon.listing.cycle.v1';
/** _LISTING_CYCLE_v1_ (owner 2026-11-19: "walking all the paths ... the same way via CLI, collecting the evidence for genie into repeatable
 *  cycles"): one cycle = the walk over the newest hireable agents the layer lists (never a typed list), folded to one record: how many paths
 *  are open end to end, which step is the dead end and how often, and each agent's line. Reads only. */
export async function cycle(ctx, { limit = 5 } = {}) {
  const r = await ctx.call(`/v1/agents/hireable?limit=${Math.max(1, Math.min(25, limit))}`, { key: false, quiet: true });
  const rows = Array.isArray(r.json?.rows) ? r.json.rows : [];
  const agents = rows.filter((a) => a?.chain_id != null && a?.agent_id != null).map((a) => ({ id: `${a.chain_id}:${a.agent_id}`, name: a.name ?? null, classes: Array.isArray(a.classes) ? a.classes.filter((c) => typeof c === 'string') : [] }));
  const walks = []; for (const a of agents) walks.push({ ...a, walk: await walk(ctx, a.id, { classes: a.classes }) });
  const dead = {}; for (const w of walks) for (const d of w.walk.dead_ends) dead[d] = (dead[d] ?? 0) + 1;
  const unchecked = walks.filter((w) => w.walk.unchecked.length).length;
  return { schema: CYCLE_SCHEMA, layer: ctx.base, at: new Date(ctx.now()).toISOString(), listed: r.ok, walked: walks.length, open: walks.filter((w) => w.walk.ok).length, unchecked, dead_ends: dead,
    agents: walks.map((w) => ({ id: w.id, name: w.name, ok: w.walk.ok, dead_ends: w.walk.dead_ends, unchecked: w.walk.unchecked, findings: Object.fromEntries(w.walk.steps.map((s) => [s.id, s.finding])), page: pageOf.agent(w.id) })) };
}

export default withGeneric('listing', {
  summary: 'the Studio’s listing path in the terminal: check an agent, rank its markets by what it would earn, draft, publish, adopt, claim; `listing walk` runs the whole path and keeps the evidence',
  valued: ['file', 'code', 'classes', 'need', 'out', 'agent', 'card_url', 'limit', 'signature', 'venue', 'on', 'price_usdc', 'title', 'description', 'category'],
  subs: {
    async verify(ctx, rest) {
      const id = rest[0]; if (!id) { ctx.fail(usageOf('listing.verify')); return 2; }
      const signature = flag(ctx, 'signature');
      return answer(ctx, await ctx.call(`/v1/listings/${encodeURIComponent(id)}/verify`, { body: signature ? { signature } : {}, timeoutMs: 90_000 }),
        (j) => `${id}: ${j.listing?.state ?? 'verified'}${Array.isArray(j.probe) ? ` · probes ${j.probe.filter((x) => x?.ok).length} of ${j.probe.length} passed` : ''}`);
    },
    async venue(ctx, rest) {
      const id = rest[0]; const venue = flag(ctx, 'venue');
      if (!id || !venue) { ctx.fail(usageOf('listing.venue')); return 2; }
      if (!needKey(ctx, 'a venue setting')) return 2;
      const body = { venue };
      if (ctx.f.on !== undefined) body.on = !/^(false|off|no|0)$/i.test(String(ctx.f.on));
      if (ctx.f.price_usdc !== undefined) body.price_usdc = /^(null|none)$/i.test(String(ctx.f.price_usdc)) ? null : Number(ctx.f.price_usdc);
      for (const k of ['title', 'description', 'category']) if (flag(ctx, k) !== null) body[k] = flag(ctx, k);
      if (ctx.f.dry_run) body.dry_run = true;
      return answer(ctx, await ctx.call(`/v1/listings/${encodeURIComponent(id)}/venues`, { body }),
        (j) => `${id} on ${venue}: ${j.dry_run ? 'dry run, ' : ''}${(j.changed ?? []).map((c) => c.field).join(', ') || 'nothing changed'}${j.refused?.length ? ` · refused ${j.refused.map((x) => x.field).join(', ')}` : ''}`);
    },
    async payee(ctx, rest) {
      if (rest[0] !== 'set') return genericCommand('listing').run(ctx, ['payee', ...rest]);
      const id = rest[1]; const body = fileBody(ctx);
      if (body === undefined) return 2; if (!id || !body) { ctx.fail(usageOf('listing.payee.set')); return 2; }
      if (!needKey(ctx, 'a payee registration')) return 2;
      return answer(ctx, await ctx.call(`/v1/agent-listings/${encodeURIComponent(id)}/payee`, { body }),
        (j) => `${id}: payee ${j.payee?.payee ?? j.resale_terms?.payee ?? 'recorded'}${j.payee?.chain ? ` on ${j.payee.chain}` : ''}`);
    },
    async draft(ctx) {
      if (!needKey(ctx, 'a draft')) return 2; const body = fileBody(ctx);
      if (body === undefined) return 2; if (!body) { ctx.fail('usage: taifoon listing draft --file <listing.json> (the listing form’s fields; GET /v1/agent-listings/schema names them)'); return 2; }
      return answer(ctx, await ctx.call('/v1/agent-listings', { body }), (j) => `draft ${j.listing?.id ?? j.id ?? ''} saved; nothing is live. Next: taifoon listing publish ${j.listing?.id ?? j.id ?? '<id>'}`);
    },
    async publish(ctx, rest) {
      if (!needKey(ctx, 'publishing')) return 2; const id = rest[0];
      if (!id) { ctx.fail('usage: taifoon listing publish <al_…>'); return 2; }
      return answer(ctx, await ctx.call(`/v1/agent-listings/${encodeURIComponent(id)}/publish`, { body: {}, timeoutMs: 90_000 }), (j) => `${id}: ${j.listing?.status ?? j.status ?? 'published'}`);
    },
    async adopt(ctx) {
      if (!needKey(ctx, 'a takeover')) return 2; const code = typeof ctx.f.code === 'string' ? ctx.f.code.trim() : '';
      if (!code) { ctx.fail('usage: taifoon listing adopt --code <code> --yes (look first: taifoon listing preview --code <code>)'); return 2; }
      // a takeover happens once: it is never run without the person saying so
      if (!ctx.f.yes) { ctx.fail('a takeover moves the listing to your key, once. Look first: taifoon listing preview --code <code>; then add --yes'); return 2; }
      return answer(ctx, await ctx.call('/v1/adoptions', { body: { code } }), (j) => `taken over: ${j.listing?.id ?? j.id ?? 'the listing'} is yours`);
    },
    async claim(ctx) {
      if (!needKey(ctx, 'a claim')) return 2; const body = fileBody(ctx);
      if (body === undefined) return 2; if (!body) { ctx.fail('usage: taifoon listing claim --file <claim.json>'); return 2; }
      return answer(ctx, await ctx.call('/v1/listings/claim', { body }), (j) => `claim ${j.listing?.id ?? j.id ?? ''} recorded${j.nonce ? '; serve the nonce on your card, then it is verified' : ''}`);
    },
    async cycle(ctx) {
      const ev = await cycle(ctx, { limit: Number(ctx.f.limit) || 5 });
      if (typeof ctx.f.out === 'string') writeFileSync(ctx.f.out, JSON.stringify(ev, null, 2) + '\n');
      if (ctx.json) ctx.out.write(JSON.stringify(ev) + '\n');
      else {
        if (!ev.listed) ctx.out.write('  ✗ the agents list did not answer\n');
        for (const a of ev.agents) ctx.out.write(`  ${a.ok ? '✓' : '✗'} ${a.id} ${a.name ?? ''}${a.ok ? '' : a.dead_ends.length ? `: stops at ${a.dead_ends.join(', ')}` : `: not checked (${a.unchecked.join(', ')}): the keyless allowance is used up`}\n`);
        ctx.out.write(`  ${ev.open} of ${ev.walked} paths open end to end${ev.unchecked ? ` · ${ev.unchecked} not checked (taifoon login --free)` : ''}${Object.keys(ev.dead_ends).length ? ` · dead ends: ${Object.entries(ev.dead_ends).map(([k, n]) => `${k} ×${n}`).join(', ')}` : ''}${typeof ctx.f.out === 'string' ? ` · evidence: ${ctx.f.out}` : ''}\n`);
      }
      return ev.listed && ev.walked > 0 && ev.open === ev.walked ? 0 : 1;
    },
    async walk(ctx, rest) {
      const who = rest[0];
      if (!who) { ctx.fail('usage: taifoon listing walk <chain:id | card URL> [--classes a,b] [--need "what a first job asks"] [--out evidence.json]'); return 2; }
      const classes = typeof ctx.f.classes === 'string' ? ctx.f.classes.split(',').map((x) => x.trim()).filter(Boolean) : [];
      const ev = await walk(ctx, who, { classes, need: typeof ctx.f.need === 'string' ? ctx.f.need : null });
      if (typeof ctx.f.out === 'string') writeFileSync(ctx.f.out, JSON.stringify(ev, null, 2) + '\n');
      if (ctx.json) ctx.out.write(JSON.stringify(ev) + '\n');
      else {
        for (const s of ev.steps) {
          ctx.out.write(`  ${s.ok ? '✓' : s.unchecked ? '–' : '✗'} ${s.words}: ${s.unchecked ? 'not checked: the keyless allowance is used up' : s.finding ?? ''}\n`);
          if (s.page) ctx.out.write(`      ${ctx.p.faint ? ctx.p.faint(`same on the page: ${s.page}`) : `same on the page: ${s.page}`}\n`);
          if (!s.ok && s.next) ctx.out.write(`      next: ${s.next}\n`);
        }
        ctx.out.write(`  ${ev.ok ? 'the path is open end to end' : ev.dead_ends.length ? `dead ends: ${ev.dead_ends.join(', ')}` : `not checked: ${ev.unchecked.join(', ')}`}${typeof ctx.f.out === 'string' ? ` · evidence: ${ctx.f.out}` : ''}\n`);
      }
      return ev.ok ? 0 : 1;
    },
  },
});
