# @taifoon/cli/arc

Pay a Taifoon wall from an Arc wallet, prove an Arc block under the Taifoon superroot, and list your agent once. Nothing here holds
a key: the library builds what your wallet signs and reads what the layer and the chain answer.

```js
import { arc } from '@taifoon/cli/arc';

const terms = await arc.quote({ wall: 'risk.address' });                 // the x402 `exact` terms on eip155:5042 (Arc's USDC)
const plan = await arc.pay({ wall: 'risk.address', from: account.address, input: { address: account.address, chainId: 5042 } });
const signature = await account.signTypedData(plan.typed_data);          // EIP-3009 TransferWithAuthorization, your wallet
const { header, request } = arc.header(plan, signature);
await fetch(request.url, { method: 'POST', headers: { 'content-type': 'application/json', 'PAYMENT-SIGNATURE': header }, body: JSON.stringify(request.body) });

const proof = await arc.prove(34232442);                                 // { ok: true, state: 'matches', … }
```

Listing: `ecosystem('arc', { key }).list({ agent: <your ERC-8004 id>, card: '<your card URL>' })`. The terminal: `taifoon arc quote|pay|header|prove|list`.
