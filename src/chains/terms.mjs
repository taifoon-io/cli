// A Taifoon wall's x402 terms for one network: the wall answers 402 to a request without payment; its `x402.accepts` name every
// network it takes (the scheme, the asset, the amount, the payee), `x402.facilitator_choice` the facilitators a payer may name.
// Everything here is read from that answer; a network the wall does not take is the reason `network_not_offered` with the ones it does.
export const CLASS_PATH = '/v1/x402/class/';
export const DISCOVERY_PATH = '/.well-known/x402';

const pathOfUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.pathname + x.search : null; } catch { return null; } };

/** the layer path of a wall: a class id (risk.address), a path (/v1/…) or the https URL of a wall on the layer */
export function wallPathOf(wall) {
  const w = String(wall ?? '').trim();
  if (w.startsWith('/')) return w;
  if (/^https:\/\//.test(w)) return pathOfUrl(w);
  return /^[a-z0-9][a-z0-9._-]*$/i.test(w) ? `${CLASS_PATH}${encodeURIComponent(w)}` : null;
}

/** the first class wall the layer lists in its x402 discovery document, as a layer path; null when it lists none */
export function firstClassWall(doc) {
  return (Array.isArray(doc?.resources) ? doc.resources : []).map(pathOfUrl).find((p) => p?.startsWith(CLASS_PATH)) ?? null;
}

const acceptsOf = (body) => (Array.isArray(body?.x402?.accepts) ? body.x402.accepts : Array.isArray(body?.accepts) ? body.accepts : []);
const unitsOf = (a) => String(a?.amount ?? a?.maxAmountRequired ?? '');

/** the wall's terms for one network (a row of networks.mjs), from its 402 answer. Pure. */
export function termsOf(network, status, body) {
  const all = acceptsOf(body);
  if (status !== 402 || !all.length) return { ok: false, reason: 'no_terms', network: network.caip2, status, code: body?.code ?? null };
  const mine = all.filter((a) => a?.network === network.caip2 && /^\d+$/.test(unitsOf(a)) && typeof a.payTo === 'string' && typeof a.asset === 'string');
  if (!mine.length) return { ok: false, reason: 'network_not_offered', network: network.caip2, offered: [...new Set(all.map((a) => a?.network).filter(Boolean))] };
  const x = body?.x402 ?? {};
  return {
    ok: true, network: network.caip2, name: network.name, x402_version: x.x402Version ?? null,
    resource: x.resource && typeof x.resource === 'object' ? x.resource : { url: mine[0].resource ?? null },
    price_units: body?.terms?.price_units ?? unitsOf(mine[0]),
    accepts: mine.map((a) => ({ scheme: a.scheme, asset: a.asset, amount: unitsOf(a), pay_to: a.payTo, max_timeout_s: a.maxTimeoutSeconds ?? null,
      token: a.extra?.name ?? null, extra: a.extra ?? {}, raw: a })),
    facilitators: Array.isArray(x.facilitator_choice?.networks?.[network.caip2]) ? x.facilitator_choice.networks[network.caip2] : [],
    facilitator_named_in: x.facilitator_choice?.named_in ?? null,
  };
}

/**
 * read a wall's terms for a network: GET the wall (a class wall answers 402 to a GET as to a POST; nothing is paid).
 * No wall named: the first class wall of the layer's discovery document. deps.get is the layer GET of src/run.mjs or the CLI context.
 */
export async function readTerms({ network, wall = null }, { get }) {
  let path = wall ? wallPathOf(wall) : null;
  if (wall && !path) return { ok: false, reason: 'bad_wall', network: network.caip2, wall };
  if (!path) {
    const d = await get(DISCOVERY_PATH, { withKey: false, key: false, quiet: true });
    path = firstClassWall(d?.json);
    if (!path) return { ok: false, reason: 'no_wall_listed', network: network.caip2 };
  }
  const r = await get(path, { withKey: false, key: false, quiet: true });
  return { ...termsOf(network, r?.status ?? null, r?.json ?? null), wall: path };
}
