// _STREAM_ORDER_v1_ — the order `taifoon stream --all` prints in. Two sources arrive interleaved: the pipe (GET /v1/pipe/stream:
// `at` in seconds and a `seq`) and the coord stream's lanes (GET /v1/stream: `ts` in milliseconds, no seq). Arrival order mixes them,
// and inside the pipe a batch marker or a folded leaf arrives after newer moves while carrying the seq of the last move it folds
// (coordpipe fold.rs). The view wants one deterministic order.
//
// The key is K = (second, arrival, source, seq, kind, id) — Yellowstone orders by (slot, index); ours is (time, seq). The pipe's `at`
// has one-second resolution, so time orders by the SECOND (pipe `at`, lane `ts` floored); inside one second nothing knows which
// came first across the two sources, so ARRIVAL decides there. Source, seq and kind only break a tie of the same arrival
// millisecond (in practice rare). In --order seq a frame with no seq (a lane) is not ordered: it is printed as it arrives.
//
// Clocks. --order time is OPT-IN (the default is arrival): the pipe's `at` is box 116's clock, a lane's `ts` the relay's (or its
// source's), and time ordering is only as good as their agreement (within ~1 s); a source behind the others makes its events
// "late" (printed at once, counted in stats.late). A frame stamped in the future does not move the "already printed" mark. Fold
// events (a batch marker, a leaf) are timed by their arrival: a folded leaf keeps its move's old `at` and a replayed marker its
// seal `at`, while coordpipe sends a batch's leaves and then its marker — arrival keeps that order, and keeps a fold among the
// moves it arrives with. Known limit: when a future-stamped frame is the oldest held one, its release takes the smaller keys
// with it a little early, so another source's frame for that second arriving just after is counted late.
//
// The merge is a min-heap with a bounded reorder window (Firedancer's stem polls its links against per-link expected seqs; a stream
// over the internet cannot wait for a silent source, so the bound is time): once the OLDEST-ARRIVED held event has waited `windowMs`,
// it and every held event with a smaller key are released, smallest key first. So no event waits longer than the window, however
// fast smaller keys keep arriving; an event whose key is already below the last one printed cannot be put in order any more and
// is printed at once, never held. `--order arrival` keeps the old zero-latency behaviour; `--order seq` orders the pipe
// by (seq, kind) for a replay.

export const ORDERS = ['time', 'seq', 'arrival'];
export const WINDOW_MS = 1500; // the lanes' wake debounce on the relay (the relay's coordination/stream route) is 1.5 s
export const DRAIN_EVERY_MS = 250;
export const KIND_RANK = { envelope: 0, ack: 1, lost: 2, dropped: 3, leaf: 4, batch: 5 };
const SRC_RANK = { pipe: 0, lanes: 1, headers: 2 };

export const idOf = (ev) => {
  const d = ev?.data && typeof ev.data === 'object' ? ev.data : {};
  return String(d.envelope?.id ?? d.batch?.batch ?? d.batch?.id ?? d.leaf?.id ?? d.id ?? ev?.id ?? '');
};

/** a timestamp in any unit (s, ms, µs, ns) as ms: the relay's lanes carry ms, its hello µs, the pipe seconds */
export function msOf(x) {
  let v = x;
  while (v > 1e14) v /= 1000; // µs or ns → ms
  return v > 1e11 ? v : v * 1000; // ms stays, seconds → ms
}
/** the time of an event in ms: the pipe's `at`; a lane frame's own `ts` (a lane frame also carries its source's `at`, e.g. the
 * root lane's superroot time: not the frame's); null when it carries none */
export function timeOf(ev, src) {
  const d = ev?.data && typeof ev.data === 'object' ? ev.data : {};
  const first = src === 'lanes' ? ['ts', 'at'] : ['at', 'ts'];
  for (const f of first) if (typeof d[f] === 'number') return msOf(d[f]);
  return null;
}

/** K for one event; `arrivedMs` stands in for an event with no time of its own */
export function keyOf(ev, src, arrivedMs, order = 'time') {
  const d = ev?.data && typeof ev.data === 'object' ? ev.data : {};
  const seq = typeof d.seq === 'number' ? d.seq : Number.MAX_SAFE_INTEGER;
  const kind = KIND_RANK[ev?.event] ?? KIND_RANK[d.kind] ?? 9;
  // a fold (batch marker, leaf): its arrival, not its move's or its seal's old at
  const t = ev?.event === 'batch' || ev?.event === 'leaf' ? arrivedMs : timeOf(ev, src) ?? arrivedMs;
  if (order === 'seq') return [seq, kind, SRC_RANK[src] ?? 9, t, idOf(ev)];
  return [Math.floor(t / 1000), arrivedMs, SRC_RANK[src] ?? 9, seq, kind, idOf(ev)];
}

export function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

/** a binary min-heap over { key } */
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  peek() { return this.a[0]; }
  push(x) {
    const a = this.a; a.push(x); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (compareKeys(a[i].key, a[p].key) >= 0) break; [a[i], a[p]] = [a[p], a[i]]; i = p; }
  }
  pop() {
    const a = this.a; const top = a[0]; const last = a.pop();
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1; const r = l + 1; let m = i;
        if (l < a.length && compareKeys(a[l].key, a[m].key) < 0) m = l;
        if (r < a.length && compareKeys(a[r].key, a[m].key) < 0) m = r;
        if (m === i) break; [a[i], a[m]] = [a[m], a[i]]; i = m;
      }
    }
    return top;
  }
}

/**
 * The ordered merge. `release(ev, src)` is called in key order; push() never blocks. drain() releases what has waited the window;
 * close() releases everything. `now` is injectable for tests.
 */
export function orderer({ order = 'time', windowMs = WINDOW_MS, release, now = () => Date.now(), onError }) {
  if (!ORDERS.includes(order)) throw new Error(`--order ${order}: one of ${ORDERS.join(', ')}`);
  const heap = new Heap(); const fifo = []; let head = 0; let lastOut = null;

  const stats = { pushed: 0, released: 0, max_held: 0, errors: 0 };
  // the "already printed" mark moves only with keys not stamped ahead of their arrival second (+2 s of tolerance): a future-stamped
  // frame is printed in order, but it cannot make every later event late
  const out = (x) => {
    stats.released++;
    if (x.key && (order !== 'time' || x.key[0] <= Math.floor(x.at / 1000) + 2)) lastOut = x.key;
    try { release(x.ev, x.src); } catch (e) { stats.errors++; onError?.(e); }
  };
  const api = {
    order,
    stats,
    get held() { return heap.size; },
    push(ev, src) {
      stats.pushed++;
      if (order === 'arrival') { out({ ev, src }); return; }
      const at = now();
      const hasSeq = typeof ev?.data?.seq === 'number';
      if (order === 'seq' && !hasSeq) { out({ ev, src, key: null }); return; } // no seq to order by: as it arrives, lastOut untouched
      const x = { key: keyOf(ev, src, at, order), at, ev, src, done: false };
      if (lastOut && compareKeys(x.key, lastOut) < 0) { stats.late = (stats.late ?? 0) + 1; out({ ...x, key: null }); return; } // too late to order: at once
      heap.push(x); fifo.push(x);
      if (heap.size > stats.max_held) stats.max_held = heap.size;
    },
    drain(force = false) {
      const t = now();
      for (;;) {
        while (head < fifo.length && fifo[head].done) head++;
        if (head >= fifo.length) break;
        const oldest = fifo[head];
        if (!force && oldest.at + windowMs > t) break;
        // the oldest-arrived has aged: it and everything with a smaller key go now, in key order
        while (heap.size && compareKeys(heap.peek().key, oldest.key) <= 0) { const x = heap.pop(); x.done = true; out(x); }
      }
      if (head > 1024) { fifo.splice(0, head); head = 0; }
    },
    close() { api.drain(true); },
  };
  return api;
}
