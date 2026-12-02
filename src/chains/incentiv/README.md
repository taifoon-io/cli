# @taifoon/cli/incentiv

Pay a Taifoon wall on Incentiv (eip155:24101), prove an Incentiv block under the Taifoon superroot, and list your agent once. Incentiv's
USDC takes no EIP-3009 authorization, so the wall offers Incentiv's own two x402 schemes
([spec](https://github.com/IncentivNetwork/incentiv-x402-public/blob/main/docs/SPEC.md)); the facilitator x402.incentiv.io settles both.
Nothing here holds a key.

```js
import { incentiv, userOpHashOf } from '@taifoon/cli/incentiv';

const terms = await incentiv.quote({ wall: 'risk.address' });            // incentiv-eoa-tx and incentiv-userop, the asset, the payee

// an EOA: one signed type-2 transaction (you pay its gas in CENT); nonce and fees are read from the chain for you
const plan = await incentiv.pay({ wall: 'risk.address', from: account.address });
const raw = await wallet.request({ method: 'eth_signTransaction', params: [plan.transaction] });   // the deadline is in its access list
const { header, request } = incentiv.header(plan, raw);
await fetch(request.url, { method: 'POST', headers: { 'content-type': 'application/json', 'PAYMENT-SIGNATURE': header }, body: JSON.stringify(request.body) });

// a smart account: an ERC-4337 v0.7 operation on the payment's own nonce lane, without a paymaster (gas in CENT)
const op = await incentiv.pay({ wall: 'risk.address', from: smartAccount, scheme: 'incentiv-userop' });
const filled = { ...op.user_operation, ...(await bundler.estimateUserOperationGas(op.user_operation)), maxFeePerGas, maxPriorityFeePerGas };
const signature = await owner.signMessage({ message: { raw: userOpHashOf(filled, op.entry_point, 24101) } });
const paid = incentiv.header(op, { ...filled, signature });

const proof = await incentiv.prove(7116144);                             // { ok: true, state: 'matches', … }
```

Listing: `ecosystem('incentiv', { key }).list({ agent: <your ERC-8004 id>, card: '<your card URL>' })`. The terminal:
`taifoon incentiv quote|pay|header|prove|list` (`--scheme incentiv-userop` for a smart account).
