// taifoon protocols — the protocols the layer reads (the table's read), and bringing one: a chain's or a venue's contracts and
// events from a manifest file, checked by the layer and queued for an admin (--dry_run keeps nothing).
import { withGeneric } from './index.mjs';
import { answer, fileBody, usageOf } from '../act.mjs';

export default withGeneric('protocols', {
  valued: ['file'],
  subs: {
    async register(ctx) {
      const body = fileBody(ctx);
      if (body === undefined) return 2; if (!body || typeof body !== 'object') { ctx.fail(usageOf('protocols.register')); return 2; }
      return answer(ctx, await ctx.call('/v1/protocols/register', { body: { ...body, ...(ctx.f.dry_run ? { dry_run: true } : {}) } }),
        (j) => `${body.id ?? 'manifest'}: ${ctx.f.dry_run ? 'checked, nothing kept' : 'submitted'}${j.hash ? ` · ${j.hash}` : ''}`);
    },
  },
});
