# @taifoon/cli/starknet

Pay a Taifoon wall from a Starknet account, prove a Starknet block under the Taifoon superroot, and list your agent once. The payment
is x402 `exact` on Starknet: your account signs a SNIP-12 (revision 1) message of a SNIP-9 outside execution holding one
`transfer(payTo, amount)`, and the facilitator named in the 402 (`extra.feePayer`) executes it and pays the gas. Nothing here holds a key.

```js
import { starknet } from '@taifoon/cli/starknet';

const terms = await starknet.quote({ wall: 'market.price' });           // reason network_not_offered until a wall takes Starknet

const plan = await starknet.pay({ wall: 'market.price', from: account.address });
const signature = await account.signMessage(plan.typed_data);           // starknet.js Account: [r, s] felts
const { header, request } = starknet.header(plan, signature);
await fetch(request.url, { method: 'POST', headers: { 'content-type': 'application/json', 'PAYMENT-SIGNATURE': header }, body: JSON.stringify(request.body) });

const proof = await starknet.prove(18868928);                            // blocks under chain id 1000007; felts compared padded to 32 bytes
```

Today the walls take Starknet on Sepolia only (test USDC); the mainnet rail opens when coord names its pay token, payee and
facilitator. `quote` says which networks a wall takes now. The terminal: `taifoon starknet quote|pay|header|prove|list`.
