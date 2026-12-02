// Record what the chain verbs read, for test/chains.test.mjs: node test/record-chains.mjs <wall> <network>:<block> …
// Runs `taifoon <network> quote <wall>` and `taifoon <network> prove <block>` against the live layer and the chains' RPCs and stores
// every answer as-is (no edits), keyed by "METHOD url body". Re-record when the wall's terms or the proof format change.
import { writeFileSync } from 'node:fs';
import { main } from '../src/main.mjs';
import { keyOfUrl, sink } from './fixture-layer.mjs';

const [wall, ...blocks] = process.argv.slice(2);
if (!wall || !blocks.length) { console.error('usage: node test/record-chains.mjs <wall> <network>:<block> …'); process.exit(2); }
const responses = {};
const rec = async (url, init) => {
  const r = await fetch(url, init);
  const text = await r.text();
  responses[keyOfUrl(url, init)] = { status: r.status, json: JSON.parse(text) };
  return new Response(text, { status: r.status });
};
const io = { out: sink(), err: sink(), env: {}, fetch: rec };
const runs = [];
for (const nb of blocks) {
  const [network, block] = nb.split(':');
  runs.push({ network, quote: await main([network, 'quote', wall, '--json'], io), prove: await main([network, 'prove', block, '--json'], io), block: Number(block) });
}
const fx = { recorded_at: new Date().toISOString(), wall, runs, responses };
writeFileSync(new URL('./fixtures/chains-live.json', import.meta.url), JSON.stringify(fx, null, 1) + '\n');
console.log(`chains-live: ${Object.keys(responses).length} answers; ${JSON.stringify(runs)}`);
