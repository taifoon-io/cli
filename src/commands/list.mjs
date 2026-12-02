// taifoon list — list an agent once on the discovery markets (POST /v1/list), see where it stands on each (list show), and keep it
// live (list keep: ask again only where a market failed; a market held on its account holder's approval shows the link to open). The markets are
// the venues registry's list markets: the layer names them, the CLI never types them; --markets passes the ids the caller names.
//   list <chain:id | board ref> [--markets a,b] [--door url] [--listing al_…]    your key, with a running plan
//   list show <list id> · list listed --market <id>                              reads, also MCP tools
//   list move <agent> --status paused | delisted | live                          your step, your key
//   list keep <list id>                                                          read, then ask again where it failed
import { withGeneric } from './index.mjs';
import { answer, flag, listFlag, needKey, usageOf } from '../act.mjs';

/** what a list step's markets need: ask again (failed), a link only its account holder opens, or nothing (a held row names its why). Pure. */
export function keepOf(list) {
  const again = []; const links = []; const states = [];
  for (const [market, m] of Object.entries(list?.markets ?? {})) {
    const keep = m?.keep?.state ?? null;
    states.push({ market, state: m?.state ?? null, keep, why: m?.why ?? m?.keep?.why ?? null });
    if (m?.state === 'failed') again.push(market);
    else if (m?.approval?.url) links.push({ market, url: m.approval.url, expires_at: m.approval.expires_at ?? null });
  }
  return { again, links, states };
}

const post = async (ctx, body) => ctx.call('/v1/list', { body, timeoutMs: 60_000 });
const marketLine = (m) => `${m.market} ${m.state ?? '—'}${m.keep ? ` (${m.keep})` : ''}${m.why ? `: ${m.why}` : ''}`;

const g = withGeneric('list', {
  summary: 'list an agent once on the discovery markets, see where it stands on each, and keep it live',
  valued: ['markets', 'door', 'listing', 'status', 'market'],
  subs: {
    async move(ctx, rest) {
      const agent = rest[0]; const status = flag(ctx, 'status');
      if (!agent || !status) { ctx.fail(usageOf('list.move')); return 2; }
      if (!needKey(ctx, 'moving a list step')) return 2;
      return answer(ctx, await post(ctx, { agent, status }), (j) => `${j.list?.id ?? agent}: ${j.list?.status ?? status}`);
    },
    async keep(ctx, rest) {
      const id = rest[0]; if (!id) { ctx.fail(usageOf('list.keep')); return 2; }
      const r = await ctx.call(`/v1/list/${encodeURIComponent(id)}`, { key: false });
      if (!r.ok || !r.json?.list) { ctx.fail(r.json?.error ?? r.error ?? `answered ${r.status ?? 'nothing'}`, { status: r.status, body: r.json }); return 1; }
      const list = r.json.list; const k = keepOf(list);
      let asked = null;
      if (k.again.length) {
        if (!needKey(ctx, 'asking again')) return 2;
        const a = await post(ctx, { agent: list.agent?.ref, markets: k.again, ...(list.listing ? { listing: list.listing } : {}) });
        asked = { ok: a.ok, status: a.status, markets: k.again, error: a.ok ? null : a.json?.error ?? a.error ?? null };
      }
      if (ctx.json) { ctx.out.write(JSON.stringify({ ok: !asked || asked.ok, id, status: list.status, markets: k.states, asked, links: k.links }) + '\n'); return asked && !asked.ok ? 1 : 0; }
      for (const m of k.states) ctx.out.write(`  ${m.state === 'listed' && m.keep !== 'gone' ? '✓' : m.state === 'queued' ? '…' : '✗'} ${marketLine(m)}\n`);
      for (const l of k.links) ctx.out.write(`  → ${l.market}: only its account holder opens ${l.url}\n`);
      if (asked) ctx.out.write(`  ${asked.ok ? '✓' : '✗'} asked again: ${asked.markets.join(', ')}${asked.error ? ` (${asked.error})` : ''}\n`);
      return asked && !asked.ok ? 1 : 0;
    },
  },
});

export default {
  ...g,
  async run(ctx, rest) {
    if (['show', 'listed', 'move', 'keep'].includes(rest[0])) return g.run(ctx, rest);
    const agent = rest[0]; if (!agent) { ctx.fail(usageOf('list.post')); return 2; }
    if (!needKey(ctx, 'listing')) return 2;
    const markets = listFlag(ctx, 'markets'); const door = flag(ctx, 'door'); const listing = flag(ctx, 'listing');
    const body = { agent, ...(markets ? { markets } : {}), ...(door ? { door } : {}), ...(listing ? { listing } : {}) };
    return answer(ctx, await post(ctx, body), (j) => `${j.list?.id ?? agent}: ${Object.entries(j.list?.markets ?? {}).map(([m, x]) => `${m} ${x?.state ?? '—'}`).join(' · ') || 'asked'} · next: taifoon list show ${j.list?.id ?? '<id>'}`);
  },
};
