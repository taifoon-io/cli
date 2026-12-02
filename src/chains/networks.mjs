// The networks of the ecosystem libraries and of `taifoon chain`: every row of coord's chain table (lang/cue/chains.cue →
// lang/gen/chain-kinds.json, vendored by scripts/vendor-resale.mjs) that is no devnet and whose family a library here pays on.
// Nothing is typed: a chain added to chains.cue gets its verb, its quote, its payment and its proof here with the next vendoring.
import { readFileSync } from 'node:fs';

const TABLE = JSON.parse(readFileSync(new URL('../../vendor/resale/core/coord-lang/chain-kinds.json', import.meta.url), 'utf8'));
/** the families a payment is built for here: the EVM (exact, the Incentiv schemes) and Starknet (SNIP-9 exact) */
export const FAMILIES = Object.freeze(['evm', 'starknet']);

/** the word a builder types for a row: its key when it is a word (starknet), else the first word of its name (Avalanche C-Chain → avalanche) */
export const verbOf = (row) => (/^[a-z][a-z0-9-]*$/.test(row.key) ? row.key : String(row.name).split(/\s+/)[0].toLowerCase());

/** one network: its CAIP-2 id, name, family, EVM chain id, the chain id its blocks are proven under, and the table's own RPC */
function networkOf_(caip2, row) {
  const evm = row.family === 'evm' ? Number(row.key) : null;
  return Object.freeze({ verb: verbOf(row), caip2, name: row.name, family: row.family, chain_id: evm,
    proof_chain: evm ?? row[row.family]?.spinner_id ?? null, rpc: row[row.family]?.rpc ?? null, final_status: row[row.family]?.final_status ?? null });
}

export const NETWORKS = Object.freeze(Object.entries(TABLE.chains).filter(([, r]) => !r.devnet && FAMILIES.includes(r.family)).map(([c, r]) => networkOf_(c, r)));
if (new Set(NETWORKS.map((n) => n.verb)).size !== NETWORKS.length) throw new Error('chain-kinds.json: two networks share one verb');

/** a network by its verb (avalanche), CAIP-2 id (eip155:43114) or EVM chain id (43114); null when the table has none */
export function networkOf(word) {
  const w = String(word ?? '').trim().toLowerCase();
  return NETWORKS.find((n) => n.verb === w || n.caip2.toLowerCase() === w || (n.chain_id !== null && String(n.chain_id) === w)) ?? null;
}
