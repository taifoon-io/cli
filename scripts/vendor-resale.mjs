#!/usr/bin/env node
// The published CLI is self-contained: `taifoon send` needs the genome + envelope builders that live in packages/resale (and the
// keccak they import from packages/addresses); `taifoon chain` needs the chain table and that keccak. This copies exactly that closed import set into vendor/, keeping the relative layout so
// their own relative imports resolve, and records each file's sha256 in vendor/VENDORED.json.
//   node scripts/vendor-resale.mjs           write vendor/ from the monorepo sources
//   node scripts/vendor-resale.mjs --check   fail when vendor/ differs from the sources (skipped outside the monorepo)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKGS = join(CLI, '..');
const VENDOR = join(CLI, 'vendor');
// the closed set `send` loads (ports/genome.mjs + runtime/pipe-client.mjs and everything they import), relative to packages/
export const FILES = [
  'resale/ports/genome.mjs',
  'resale/ports/transition.mjs',
  'resale/ports/coord-lang/genome-keys.mjs',
  'resale/runtime/pipe-client.mjs',
  'resale/runtime/pipe-peer.mjs',                // _PIPE_PEER_v1_: pipe-client sends the token only to an authenticated pipe
  'resale/runtime/pipe-sealed.mjs',
  'resale/runtime/match-units.mjs',              // _MATCH_UNITS_v1_: the fake pipe ranks one canonical unit at a time
  // its table, coord lang/gen/match-terms.json, is written beside it by `coord gen` (row match-terms-cli) as coord's public variant
  'resale/runtime/coord-lang/pipe.mjs',
  'resale/runtime/coord-lang/agreement.mjs', // _ONE_FORMAT_v1_: pipe-client checks the agreement before it leaves
  'resale/runtime/coord-lang/agreement.json',  // its vectors (lang/vectors/agreement.json), so the published tests run them (stream's inline check)
  'resale/core/class-id.mjs',                    // _CLASS_IDS_v1_: a --class flag takes either id; the call sends the old one (keyClass)
  'resale/runtime/coord-lang/class-aliases.json', // its table (coord lang/gen/class-aliases.json)
  'resale/core/coord-lang/chain-kinds.json',     // the chain table (coord lang/gen/chain-kinds.json): the networks of `taifoon chain` (src/chains)
  'addresses/keccak.mjs',
];
const sha = (b) => createHash('sha256').update(b).digest('hex');

const check = process.argv.includes('--check');
if (!existsSync(join(PKGS, 'resale'))) { console.log('vendor-resale: not in the monorepo; nothing to compare'); process.exit(0); }
const manifest = { schema: 'taifoon.cli.vendored.v1', source: 'packages/ (resale genome + envelope builders, addresses keccak)', files: {} };
let drift = 0;
for (const f of FILES) {
  const src = readFileSync(join(PKGS, f));
  manifest.files[f] = sha(src);
  const dst = join(VENDOR, f);
  if (check) {
    if (!existsSync(dst) || sha(readFileSync(dst)) !== manifest.files[f]) { console.error(`vendor-resale: ${f} differs from its source — run node scripts/vendor-resale.mjs`); drift++; }
  } else { mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, src); }
}
if (check) { if (drift) process.exit(1); console.log(`vendor-resale: ${FILES.length} files match their sources`); }
else { writeFileSync(join(VENDOR, 'VENDORED.json'), JSON.stringify(manifest, null, 2) + '\n'); console.log(`vendor-resale: wrote ${FILES.length} files to vendor/`); }
