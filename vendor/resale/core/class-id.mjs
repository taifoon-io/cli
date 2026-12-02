/**
 * packages/resale/core/class-id.mjs — _CLASS_IDS_v1_ (2026-10-26, coord tasks/coord-class-ids-under-categories.md). The 22 class ids of the
 * catalogue get a second id under their hire category (mcp.digest → dev_tools.digest, risk.address → legal_compliance.address_risk;
 * data.onchain_query keeps its id). The table is coord lang/gen/class-aliases.json (taifoon.class-aliases.v1), vendored by `coord gen` as
 * runtime/coord-lang/class-aliases.json: a generated data file, the one the core may read beside the lineage vocabulary (layers.test.mjs).
 * Stage 1 = ACCEPT BOTH, SEND OLD:
 *
 *   canonicalClass(id)  every id that ENTERS (a body, a query, a flag, an env value, a stored row, a register, a chain memo) → the form the
 *                       table's `canonical` names ("old" today), so a caller that sends the new id works exactly like one that sends the old
 *   keyClass(id)        → the OLD id, forever (the table's `key`): every hash, on-chain id, payment resource, sale or dedupe key, metric label
 *                       and stored counter is made from it (keccak(class) is an assurance pool's classId and its seller of record; the x402
 *                       resource URL is what a buyer paid for; the escrow termsHash/salt is derived from the class text)
 *   newClass(id)        → the new form, for display later
 *   isClassId(id)       whether the id is either form of a catalogue class
 *
 * An id in neither column is returned unchanged (it is not a class of the catalogue: the existing refusals keep refusing it); a non-string
 * is returned as it came (null stays null). Pure: classIdsOf takes any table (a test flips canonical); the exports are the vendored one's.
 */
import TABLE from '../runtime/coord-lang/class-aliases.json' with { type: 'json' };

export const CLASS_IDS_RULE = 'CLASS_IDS_v1';
export const CLASS_ALIASES_SCHEMA = 'taifoon.class-aliases.v1';

/** The four functions of one class-aliases table. Throws on a table that is not taifoon.class-aliases.v1. Pure. */
export function classIdsOf(table) {
  if (table?.schema !== CLASS_ALIASES_SCHEMA || !Array.isArray(table.pairs)) throw new Error(`class-id: not a ${CLASS_ALIASES_SCHEMA} table`);
  const form = (f, what) => { if (f !== 'old' && f !== 'new') throw new Error(`class-id: ${what} must be "old" or "new", not ${JSON.stringify(f)}`); return f; };
  const canonical = form(table.canonical, 'canonical'); const key = form(table.key ?? 'old', 'key');
  const pair = new Map();
  for (const p of table.pairs) { pair.set(p.old, p); pair.set(p.new, p); }
  const to = (f) => (id) => { if (typeof id !== 'string') return id; const p = pair.get(id); return p ? p[f] : id; };
  return Object.freeze({ canonicalClass: to(canonical), keyClass: to(key), newClass: to('new'), isClassId: (id) => typeof id === 'string' && pair.has(id), canonical, key });
}

export const CLASS_IDS = classIdsOf(TABLE);
export const { canonicalClass, keyClass, newClass, isClassId } = CLASS_IDS;
