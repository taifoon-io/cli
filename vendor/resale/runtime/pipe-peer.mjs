// packages/resale/runtime/pipe-peer.mjs — _PIPE_PEER_v1_ (vault review 2026-10-18d H-A, 2026-10-19 N-2/N-4): is the process that
// answers on the pipe's loopback port really the pipe? The sync loop signs with the coord attester and every writer carries the pipe's
// write token; whatever binds 127.0.0.1:8620 while taifoon-coordpipe restarts (an unprivileged port, a ~90 s restore) would otherwise
// be handed both. Before any request that carries the token or whose answer gets signed, the caller finds the LISTEN sockets of that
// port in the address family of the URL (127.0.0.1 → /proc/net/tcp, [::1] → /proc/net/tcp6) and requires EVERY one of them to belong to
// the pipe's own user (`coordpipe`). Checked per request — never cached. Other loopback spellings (localhost, 127.0.0.2, 0.0.0.0,
// [::ffff:127.0.0.1]) are refused: they can reach a listener this check did not look at. Linux only.
import { readFileSync, statSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { request } from 'node:http';
import { Readable } from 'node:stream';

const defaultRead = (p) => readFileSync(p, 'utf8');

/** the LISTEN sockets of a /proc/net/tcp(6) text: { addr (hex), port (number), uid, inode }. Pure. */
export function listenersOf(text) {
  // _PIPE_PEER_SCALE_v1_ (2026-10-19): on a busy box /proc/net/tcp has ~10^4 rows and only the LISTEN ones matter. Splitting every
  // row cost lane-close its whole 9 s CPU budget (CPUQuota 5 %) per run; so jump between the rows that hold the bare token " 0A "
  // (st = LISTEN is the only field that can be it) and parse only those. The f[3] check keeps the result exactly a full parse's.
  const s = String(text ?? ''), out = [];
  const body = s.indexOf('\n') + 1; // row 0 is the header
  if (body <= 0) return out;
  let i = s.indexOf(' 0A ', body);
  while (i >= 0) {
    const a = s.lastIndexOf('\n', i) + 1, e0 = s.indexOf('\n', i), e = e0 < 0 ? s.length : e0;
    const f = s.slice(a, e).trim().split(/\s+/);
    if (f.length >= 10 && f[3] === '0A') { const [addr, port] = f[1].split(':'); out.push({ addr, port: parseInt(port, 16), uid: Number(f[7]), inode: f[9] }); }
    i = e0 < 0 ? -1 : s.indexOf(' 0A ', e);
  }
  return out;
}
// the listener rows that receive a connection to the URL's address: the address itself or the family's wildcard
const V4 = { file: '/proc/net/tcp', addrs: new Set(['0100007F', '00000000']) };
const V6 = { file: '/proc/net/tcp6', addrs: new Set(['00000000000000000000000001000000', '00000000000000000000000000000000']) };

/** the uid of a user from /etc/passwd, or null. Pure given the text. */
export function uidOf(user, passwd) {
  for (const line of String(passwd ?? '').split('\n')) { const f = line.split(':'); if (f[0] === user && f.length > 3) return Number(f[2]); }
  return null;
}

/** the family of a pipe URL's host: 'v4' (127.0.0.1), 'v6' ([::1]), 'other-loopback' (any other spelling that reaches this host),
 *  or 'remote'. Pure. */
export function hostFamily(hostname) {
  const h = String(hostname ?? '').toLowerCase();
  if (h === '127.0.0.1') return 'v4';
  if (h === '[::1]') return 'v6';
  if (h === 'localhost' || h.endsWith('.localhost') || /^127\./.test(h) || h === '0.0.0.0' || h === '[::]' || /^\[::ffff:/.test(h) || /^\[0*:0*:0*:0*:0*:0*:0*:0*1?\]$/.test(h)) return 'other-loopback';
  return 'remote';
}

/** `{ ok: true, inode, uid }` when every listener of `url`'s port, in its address family, belongs to `user`; else `{ ok: false, why }`. */
export function checkPipePeer(url, { user = process.env.PIPE_PEER_USER || 'coordpipe', read = defaultRead } = {}) {
  let u; try { u = new URL(url); } catch { return { ok: false, why: 'bad-url' }; }
  const fam = hostFamily(u.hostname);
  if (fam === 'remote') return { ok: false, why: `not-loopback:${u.hostname}` };
  if (fam === 'other-loopback') return { ok: false, why: `ambiguous-loopback:${u.hostname} (use 127.0.0.1 or [::1])` };
  const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
  const t = fam === 'v4' ? V4 : V6;
  let rows; try { rows = listenersOf(read(t.file)).filter((r) => r.port === port && t.addrs.has(r.addr)); } catch { return { ok: false, why: `no-${t.file}` }; }
  if (!rows.length) return { ok: false, why: 'no-listener' };
  let passwd; try { passwd = read('/etc/passwd'); } catch { return { ok: false, why: 'no-passwd' }; }
  const want = uidOf(user, passwd);
  if (want === null) return { ok: false, why: `no-such-user:${user}` };
  const foreign = rows.find((r) => r.uid !== want);
  if (foreign) return { ok: false, why: `listener-uid:${foreign.uid}` };
  return { ok: true, inode: rows[0].inode, uid: want };
}

/** _PIPE_UNIX_v1_ (vault review 2026-10-19c item 6): the pipe's unix socket, in the coordpipe unit's own RuntimeDirectory. Only the
 *  directory's owner (systemd creates it for `coordpipe`, 0755) or root can put a socket there, so a squatter on :8620 cannot stand in. */
export const PIPE_SOCKET = '/run/taifoon-coordpipe/pipe.sock';
/** the default pipe base: the unix socket when this box has it, else loopback TCP (reads; the token then waits on checkPipePeer). */
export const defaultPipeBase = ({ env = process.env, exists = existsSync } = {}) =>
  env.PIPE_URL || (exists(PIPE_SOCKET) ? `unix:${PIPE_SOCKET}` : 'http://127.0.0.1:8620');

/** `{ ok: true }` when the socket at `path` is the pipe's: a socket, owned by `user`, in a directory owned by `user` that nobody else can
 *  write; else `{ ok: false, why }`. */
export function checkPipeSocket(path, { user = process.env.PIPE_PEER_USER || 'coordpipe', stat = statSync, read = defaultRead } = {}) {
  let s, d; try { s = stat(path); d = stat(dirname(path)); } catch { return { ok: false, why: 'no-socket' }; }
  if (!s.isSocket()) return { ok: false, why: 'not-a-socket' };
  let passwd; try { passwd = read('/etc/passwd'); } catch { return { ok: false, why: 'no-passwd' }; }
  const want = uidOf(user, passwd);
  if (want === null) return { ok: false, why: `no-such-user:${user}` };
  if (s.uid !== want) return { ok: false, why: `socket-uid:${s.uid}` };
  if (d.uid !== want) return { ok: false, why: `dir-uid:${d.uid}` };
  if (d.mode & 0o022) return { ok: false, why: 'dir-writable-by-others' };
  return { ok: true, uid: want, inode: String(s.ino) };
}

/** the peer check of a base: a `unix:<path>` base checks the socket, a TCP base its listeners. */
export const peerCheckOf = (base) => (String(base).startsWith('unix:') ? checkPipeSocket(String(base).slice(5)) : checkPipePeer(base));

/** _PIPE_UNIX_v1_ (item 6): where this client's requests go. A `unix:` base goes to its socket; the loopback default
 *  (http://127.0.0.1:8620) is UPGRADED to the pipe's socket when that socket checks out (Linux), so the write token never crosses TCP
 *  where the box has the socket — with no unit change. Anything else stays as given (its token still waits on pipeTokenFor). Decided
 *  once per client: a socket that later vanishes fails the request; it never falls back to TCP with the token. */
export function pipeRoute(base, { fetchImpl = globalThis.fetch, sock = checkPipeSocket, platform = process.platform, socket = PIPE_SOCKET, env = process.env, exists = existsSync, stream = false } = {}) {
  const b = String(base ?? '').replace(/\/$/, '');
  let path = b.startsWith('unix:') ? b.slice(5) : null;
  // 10-19c (coordinator, after INSTALL5): PIPE_UNIX_SOCKET, when set, is preferred for every local base — the units name it; a remote
  // edge (https) stays as given. TCP + the per-request peer check only when it is unset or the socket is not there at start.
  const named = String(env.PIPE_UNIX_SOCKET ?? '').trim();
  let host = null; try { host = new URL(b).hostname; } catch { /* unix: or empty */ }
  if (!path && named && (host === null || hostFamily(host) !== 'remote') && exists(named)) path = named;
  if (!path && b === 'http://127.0.0.1:8620' && platform === 'linux' && sock(socket).ok) path = socket;
  if (!path) return { base: b, socket: null, url: (p) => `${b}${p}`, fetch: fetchImpl };
  // `stream`: the caller reads a streamed answer (SSE), so the socket's fetch hands the body over as it comes
  return { base: `unix:${path}`, socket: path, url: (p) => `http://pipe${p}`, fetch: fetchImpl === globalThis.fetch ? (stream ? unixStreamFetch(path) : unixFetch(path)) : fetchImpl };
}

/** a fetch over a unix socket (node's global fetch has none): the subset the pipe clients use — method, headers, body, signal;
 *  answers { ok, status, json(), text() }. */
export function unixFetch(socketPath) {
  return (url, { method = 'GET', headers = {}, body = null, signal } = {}) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = request({ socketPath, path: `${u.pathname}${u.search}`, method, headers: { host: 'pipe', ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) }, signal }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('error', reject);
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: async () => text, json: async () => JSON.parse(text) }); });
    });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}

/** a fetch over a unix socket whose answer streams (the pipe's SSE): resolves on the response's head with `body` a web stream of it;
 *  text() reads the rest. For a stream reader (stream-client.mjs); the request ends when `signal` aborts or the body is cancelled. */
export function unixStreamFetch(socketPath) {
  return (url, { method = 'GET', headers = {}, signal } = {}) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = request({ socketPath, path: `${u.pathname}${u.search}`, method, headers: { host: 'pipe', ...headers }, signal }, (res) => {
      const body = Readable.toWeb(res);
      resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body, text: async () => new Response(body).text(), json: async () => new Response(body).json() });
    });
    req.on('error', reject); req.end();
  });
}

/** _PIPE_PEER_v1_ (N-2): the token to send to `base` for THIS request, or null. A remote base only over https (an edge); a
 *  loopback base only after `checkPipePeer` passes, every time; off Linux (a dev machine has no /proc) it is sent unless
 *  PIPE_PEER_CHECK=strict; PIPE_PEER_CHECK=off disables the check. `peer` is injectable for tests. */
export function pipeTokenFor(base, token, { peer = checkPipePeer, sock = checkPipeSocket, env = process.env, platform = process.platform } = {}) {
  if (!token) return null;
  if (env.PIPE_PEER_CHECK === 'off') return token;
  // item 6: a unix base gets the token only when the socket is the pipe's own (owner + directory, checked every request)
  if (String(base).startsWith('unix:')) return (platform !== 'linux' && env.PIPE_PEER_CHECK !== 'strict') || sock(String(base).slice(5)).ok ? token : null;
  let u; try { u = new URL(base); } catch { return null; }
  // a remote base gets the token only over https (TLS names the server); plain http to a name could resolve to this host's port
  // review 2026-10-19b I-3: only the edges this token is meant for (PIPE_TOKEN_HOSTS, comma-separated) — a mis-set PIPE_URL never gets it
  if (hostFamily(u.hostname) === 'remote') {
    const hosts = String(env.PIPE_TOKEN_HOSTS ?? 'api.taifoon.dev,coord.taifoon.dev').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    return u.protocol === 'https:' && hosts.includes(u.hostname.toLowerCase()) ? token : null;
  }
  if (platform !== 'linux' && env.PIPE_PEER_CHECK !== 'strict') return token;
  return peer(base).ok ? token : null;
}
