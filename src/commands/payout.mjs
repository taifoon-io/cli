// taifoon payout — how a seller, a venue, a marketplace or a reseller gets paid: its channels (a share of the layer's fee on every
// sale that names the channel) and the claim of a share held in custody (a challenge, then the proof at the seller's own identity).
// Nothing here releases money: a registered payTo is carried by a later claims root. Money nobody claimed is asked for at
// info@taifoon.io, never released from the client.
//   payout channels                                         your channels (read, also an MCP tool)
//   payout channel <id> [--pay_to 0x…] [--network eip155:N] register a channel to your key, or move its payTo
//   payout claim --venue v --seller s --pay_to 0x…          the challenge; then the same with --nonce and --proof
import { withGeneric } from './index.mjs';
import { answer, flag, needKey, usageOf } from '../act.mjs';

export default withGeneric('payout', {
  summary: 'get paid: your channels and their share of the layer’s fee, and the claim of a seller share held in custody',
  valued: ['pay_to', 'network', 'venue', 'seller', 'nonce', 'proof'],
  subs: {
    async channel(ctx, rest) {
      const channel = rest[0]; if (!channel) { ctx.fail(usageOf('payout.channel')); return 2; }
      if (!needKey(ctx, 'a channel')) return 2;
      const pay_to = flag(ctx, 'pay_to'); const network = flag(ctx, 'network');
      return answer(ctx, await ctx.call('/v1/channels', { body: { channel, ...(pay_to ? { pay_to } : {}), ...(network ? { network } : {}) } }),
        (j) => `${j.channel?.channel ?? channel}: ${j.channel?.pay_to ? `paid to ${j.channel.pay_to}` : 'held until it names a payTo'}`);
    },
    async claim(ctx) {
      const venue = flag(ctx, 'venue'); const seller = flag(ctx, 'seller'); const pay_to = flag(ctx, 'pay_to');
      if (!venue || !seller || !pay_to) { ctx.fail(usageOf('payout.claim')); return 2; }
      const nonce = flag(ctx, 'nonce'); const proof = flag(ctx, 'proof');
      const r = await ctx.call('/v1/claims/custody', { body: { venue, seller, pay_to, ...(nonce ? { nonce } : {}), ...(proof ? { proof } : {}) } });
      return answer(ctx, r, (j) => (j.registration ? `ticket ${j.ticket?.id ?? ''} pays ${j.registration.pay_to}` : j.challenge
        ? `put ${j.challenge.token} at ${(j.challenge.places ?? []).join(' or ')}, then: taifoon payout claim --venue ${venue} --seller ${seller} --pay_to ${pay_to} --nonce ${j.challenge.nonce} --proof <where you put it>`
        : `ticket ${j.ticket?.id ?? '—'} ${j.ticket?.state ?? ''}`));
    },
  },
});
