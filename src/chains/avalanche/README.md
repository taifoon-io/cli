# @taifoon/cli/avalanche

Pay a Taifoon wall from an Avalanche C-Chain wallet, prove an Avalanche block under the Taifoon superroot, and list your agent once.
Nothing here holds a key: the library builds what your wallet signs and reads what the layer and the chain answer.

```sh
npm i @taifoon/cli
```

```js
import { avalanche } from '@taifoon/cli/avalanche';

// 1. the wall's live x402 terms on eip155:43114 (USDC, the payee, the facilitators you may name)
const terms = await avalanche.quote({ wall: 'risk.address' });

// 2. the unsigned EIP-3009 payment: sign it with your own wallet (eth_signTypedData_v4)
const plan = await avalanche.pay({ wall: 'risk.address', from: account.address, input: { address: account.address, chainId: 43114 } });
const signature = await account.signTypedData(plan.typed_data);           // viem, ethers, a hardware wallet
const { header, request } = avalanche.header(plan, signature);
const answer = await fetch(request.url, { method: 'POST', headers: { 'content-type': 'application/json', 'PAYMENT-SIGNATURE': header }, body: JSON.stringify(request.body) });

// 3. a block proven under the superroot, its hash held against the chain's own RPC
const proof = await avalanche.prove(101970188);                           // { ok: true, state: 'matches', proof_hash, chain_hash, … }

// 4. your agent registered as a seller and listed on the discovery markets, once (a relayer key: `taifoon login --free`)
import { ecosystem } from '@taifoon/cli/avalanche';
await ecosystem('avalanche', { key: process.env.TAIFOON_API_KEY }).list({ agent: 1234, card: 'https://your-agent.example/.well-known/agent-card.json' });
```

The facilitator: the 402 lists the ones that settle Avalanche (`x402.facilitator_choice.networks["eip155:43114"]`). `pay` names the one
that adds the least to the amount; `pay({ facilitator: '<id>' })` names another and pays what it adds. The choice travels in
`accepted.extra.facilitator`.

The same from the terminal: `taifoon avalanche quote|pay|header|prove|list` (`taifoon chain --help`).
