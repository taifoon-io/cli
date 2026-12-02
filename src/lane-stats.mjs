// _ONE_STREAM_v1_ — the lanes of the one stream as `taifoon stream` and `taifoon-sdk coord stream` count them: a lane is where an event
// came from (an envelope: its kind × the lane it came from, the observed protocol, the sender's venue or the signal's topic; a coord-stream
// event: its lane), so the footer, `--lanes` and the measures say per lane how much arrived, how late, and when it last moved. Pure.

/** the lanes the one stream carries even when a window saw nothing from them: the coord-stream lanes, the commerce lanes of the language
 *  (agreement.mjs COMMERCE_LANES) and the side-file lanes lane-close.mjs puts on the pipe */
export const SIDE_TOPICS = ['grid', 'market.sides', 'reseller', 'listing'];
export function knownLanes(webLanes = [], commerceLanes = {}) {
  return [...new Set([...webLanes, ...Object.keys(commerceLanes).map((l) => `observe:${l}`), ...SIDE_TOPICS.map((t) => `signal:${t}`)])];
}

/** the lane of one stream event. Pure. */
export function laneOf(ev) {
  const d = ev?.data && typeof ev.data === 'object' ? ev.data : {};
  const e = d.envelope;
  if (e && typeof e === 'object') {
    const kind = String(e.kind || 'envelope');
    if (kind === 'signal') {
      const topic = String(e.to?.agent ?? '');
      const head = topic && topic !== '…' ? (topic.startsWith('market.sides') ? 'market.sides' : topic.split('.')[0]) : String(e.from?.venue ?? 'signal');
      const order = String(e.order_key ?? '');
      return `signal:${order.startsWith('listing:') ? 'listing' : head}`;
    }
    const src = d.observed?.protocol || e.from?.venue || 'unknown';
    return `${kind}:${src === '…' ? 'elided' : src}`;
  }
  return String(d.lane || ev?.event || 'message');
}

/** seconds from the pipe's accept (a pipe event's `at`, in seconds) to now, or null. A coord-stream frame is not counted: its `ts` is
 *  the fact's own time (a chain event, a decision), read on a cadence, not when the layer accepted it. Pure. */
export function latencyOf(ev, nowMs = Date.now()) {
  const d = ev?.data && typeof ev.data === 'object' ? ev.data : {};
  const at = Number(d.at);
  const acceptMs = Number.isFinite(at) && at > 1e9 && at < 1e11 && typeof d.seq === 'number' ? at * 1000 : null;
  if (acceptMs === null) return null;
  const s = (nowMs - acceptMs) / 1000;
  return s >= 0 && s < 86400 ? s : null;
}

const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };

/** the per-lane tally of a session; `live` events only count toward latency (a replay is old by design) */
export function laneTally({ now = () => Date.now() } = {}) {
  const lanes = new Map(); const lat = []; let reconnects = 0;
  return {
    add(ev, { live = true } = {}) {
      const lane = laneOf(ev); const t = now(); const x = lanes.get(lane) ?? { n: 0, last: 0, first: t };
      x.n += 1; x.last = t; lanes.set(lane, x);
      if (live) { const l = latencyOf(ev, t); if (l !== null) lat.push(l); if (lat.length > 50_000) lat.splice(0, lat.length - 50_000); }
      return lane;
    },
    reconnect() { reconnects += 1; },
    snapshot(known = []) {
      const t = now(); const rows = [];
      for (const l of new Set([...known, ...lanes.keys()])) { const x = lanes.get(l); rows.push({ lane: l, events: x?.n ?? 0, last_age_s: x ? Math.round((t - x.last) / 1000) : null, state: x ? 'live' : 'idle' }); }
      rows.sort((a, b) => b.events - a.events || a.lane.localeCompare(b.lane));
      return { lanes: rows, latency_s: { p50: pct(lat, 50), p95: pct(lat, 95), n: lat.length }, reconnects };
    },
  };
}

/** the footer line: the busiest lanes and the latency. Pure. */
export function footerOf(snap, top = 12) {
  const live = snap.lanes.filter((r) => r.events > 0);
  const ls = live.slice(0, top).map((r) => `${r.lane} ${r.events}`).join(' · ');
  const more = live.length > top ? ` · +${live.length - top} lanes` : '';
  const l = snap.latency_s; const lat = l.n ? ` · accept→here p50 ${l.p50.toFixed(1)} s p95 ${l.p95.toFixed(1)} s (n=${l.n})` : '';
  return `${live.length} lane(s): ${ls}${more}${lat}${snap.reconnects ? ` · ${snap.reconnects} reconnect(s)` : ''}`;
}

/** the `--lanes` table. Pure. */
export function lanesTable(snap) {
  const w = Math.max(4, ...snap.lanes.map((r) => r.lane.length));
  const head = `  ${'LANE'.padEnd(w)}  STATE  EVENTS  LAST`;
  const rows = snap.lanes.map((r) => `  ${r.lane.padEnd(w)}  ${r.state.padEnd(5)}  ${String(r.events).padStart(6)}  ${r.last_age_s === null ? '—' : `${r.last_age_s} s ago`}`);
  const l = snap.latency_s;
  return [head, ...rows, '', `  accept→here latency: ${l.n ? `p50 ${l.p50.toFixed(1)} s · p95 ${l.p95.toFixed(1)} s over ${l.n} live events` : 'no live event in the window'}${snap.reconnects ? ` · ${snap.reconnects} reconnect(s)` : ''}`];
}
