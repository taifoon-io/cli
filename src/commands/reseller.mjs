// taifoon reseller — the reseller's own book: the reads (book, loop, children, vaults, promos) come from the capability table, and
// two acts are written here: mint a child key for a builder (written to a file of mode 600, never printed) and revoke one.
import { writeFileSync } from 'node:fs';
import { withGeneric } from './index.mjs';
import { answer, flag, needKey, usageOf } from '../act.mjs';

export default withGeneric('reseller', {
  summary: 'resell the layer: your book, your child keys, your clients’ vaults, your promos and the reseller loop',
  valued: ['label', 'cap_usdc', 'out', 'window'],
  subs: {
    async child(ctx) {
      const label = flag(ctx, 'label'); const cap = flag(ctx, 'cap_usdc'); const out = flag(ctx, 'out');
      if (!label || !cap || !out) { ctx.fail(usageOf('reseller.child')); return 2; }
      if (!needKey(ctx, 'a child key')) return 2;
      const r = await ctx.call('/v1/access/reseller/children', { body: { label, cap_usdc: Number(cap) } });
      if (r.ok && typeof r.json?.key === 'string') {
        writeFileSync(out, `${r.json.key}\n`, { mode: 0o600 });
        r.json = { ...r.json, key: undefined, written_to: out };
      }
      return answer(ctx, r, (j) => `${j.key_id ?? 'child key'} (${j.prefix ?? ''}…, cap ${j.cap_usdc ?? cap} USDC) written to ${out}`);
    },
    async revoke(ctx, rest) {
      const id = rest[0]; if (!id) { ctx.fail(usageOf('reseller.revoke')); return 2; }
      if (!needKey(ctx, 'revoking a child key')) return 2;
      return answer(ctx, await ctx.call(`/v1/access/reseller/children/${encodeURIComponent(id)}`, { method: 'DELETE' }), () => `${id} revoked`);
    },
  },
});
