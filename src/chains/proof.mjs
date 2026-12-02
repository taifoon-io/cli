// A block of a network proven under the Taifoon superroot, held against the chain's own word: GET /v1/root/proof/<chain>/<block> on
// the layer (the sibling path from the block to its twig and the twig to the superroot), then the same block's hash from an RPC of the
// network (the builder's own with `rpc`, else the network's best endpoint the layer's rotation names now, else the chain table's).
// The two hashes compared as numbers: Starknet felts may come unpadded, the proof pads them to 32 bytes.
//   state  matches     the proof's block_hash equals the chain's
//          differs     both read, unequal (never trust that proof)
//          no_proof    the layer holds no proof of that block (its reason is the layer's)
//          chain_unread the chain's RPC did not answer for that block
const H32 = /^0x[0-9a-fA-F]{1,64}$/;
const norm = (h) => (H32.test(String(h ?? '')) ? `0x${BigInt(h).toString(16).padStart(64, '0')}` : null);

/** a JSON-RPC caller on one URL: (method, params) → result or null (never throws) */
export function rpcOf(url, fetchImpl = globalThis.fetch) {
  return async (method, params) => {
    try {
      const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const j = await r.json();
      return j?.result ?? null;
    } catch { return null; } // reason: an unanswered RPC reads as no block (chain_unread)
  };
}

/** the RPC URL a network is read from: the one named, else the layer rotation's best endpoint now, else the chain table's */
export async function rpcUrlOf(network, { get, rpc = null }) {
  if (rpc) return rpc;
  if (network.chain_id !== null) {
    const r = await get(`/v1/rpc/${network.chain_id}`, { withKey: false, key: false, quiet: true });
    if (typeof r?.json?.best === 'string') return r.json.best;
  }
  return network.rpc ?? null;
}

/** the hash of one block from the network's own RPC, normalised; null when it does not answer */
export async function chainBlockHash(network, block, call) {
  if (network.family === 'starknet') {
    const b = await call('starknet_getBlockWithTxHashes', { block_id: { block_number: Number(block) } });
    return norm(b?.block_hash);
  }
  const b = await call('eth_getBlockByNumber', [`0x${BigInt(block).toString(16)}`, false]);
  return norm(b?.hash);
}

/** the verdict of a proof answer against the chain's hash. Pure. */
export function verdictOf(proof, chainHash) {
  const p = norm(proof?.block_hash);
  if (!p) return { state: 'no_proof', reason: proof?.proof_unavailable?.reason ?? proof?.code ?? proof?.error ?? null };
  if (!chainHash) return { state: 'chain_unread', proof_hash: p };
  return { state: p === chainHash ? 'matches' : 'differs', proof_hash: p, chain_hash: chainHash };
}

/** prove one block of a network. deps: { get (layer GET), fetch (for the chain's RPC) }, args.rpc: the builder's own RPC URL */
export async function proveBlock({ network, block, rpc = null }, { get, fetch: fetchImpl = globalThis.fetch }) {
  if (!/^\d+$/.test(String(block ?? ''))) return { ok: false, state: 'bad_block', network: network.caip2 };
  if (network.proof_chain === null) return { ok: false, state: 'no_proof_chain', network: network.caip2 };
  const op = `/v1/root/proof/${network.proof_chain}/${block}`;
  const r = await get(op, { withKey: false, key: false, quiet: true, timeoutMs: 60_000 });
  const url = await rpcUrlOf(network, { get, rpc });
  const chainHash = url ? await chainBlockHash(network, block, rpcOf(url, fetchImpl)) : null;
  const v = verdictOf(r?.json, chainHash);
  const j = r?.json ?? {};
  return { ok: v.state === 'matches', ...v, network: network.caip2, proof_chain: network.proof_chain, block: Number(block), op: `GET ${op}`, status: r?.status ?? null,
    rpc_host: url ? new URL(url).host : null, twig_index: j.twig_index ?? null, proof_depth: j.proof_depth ?? null, twig_root: j.twig_root ?? null };
}
