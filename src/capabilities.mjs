// THE capability table (_CAPABILITIES_v1_): one row per verb of the `taifoon` CLI. It drives both doors:
//   the CLI     every usage line of every command starts with exactly one row's `cli` (the longest one that fits); a row whose
//               top-level verb has no hand-written command is served by the generic runner (commands/index.mjs) from its `http`
//   the MCP     `taifoon mcp` (src/mcp.mjs) serves one tool per row that has an `mcp` name, and no other tool
// test/capabilities.alignment.test.mjs fails when the CLI, the MCP server and this table drift.
//
// kind      read     a /v1 read (or the vendored address registry): a CLI verb AND an MCP tool
//           plan     a /v1 call that answers an UNSIGNED plan or a quote, never a signature: a CLI verb AND an MCP tool
//           handoff  no HTTP, no process: checks an unsigned plan and returns the command of the signer you named that a
//                    human runs with a session (no signer named: the checked plan): a CLI verb AND an MCP tool
//           act      signs, sends, spends, or mints / revokes a key: CLI ONLY, never an MCP tool. `via` names the door the CLI
//                    takes: signer (the signer command you named: signer.command / TAIFOON_SIGNER) or keychain (your own
//                    relayer key, read from the Keychain or the signer's secret store, never printed)
//           local    computed on the client (the Keychain, saved plans, the registry, several reads folded into one screen):
//                    CLI only; `why` says why it is not one /v1 op
// key       the call needs your relayer key (x-api-key): the CLI reads it from the Keychain / the signer's secret store, the MCP server from
//           TAIFOON_API_KEY in its own environment. A read with `key: false` is sent with no key at all.
// http      { method, path } with :params from the arguments in order; `query` are optional query arguments, `body` the POST
//           body's fields. `run` instead of `http` names a function of src/facts.mjs or src/prove.mjs (both doors call it).

import { MANDATE, httpOf as mandateHttp } from './mandate.mjs';

export const KINDS = Object.freeze(['read', 'plan', 'handoff', 'act', 'local']);
export const BOTH = Object.freeze(['read', 'plan', 'handoff']);
export const CLI_ONLY = Object.freeze(['act', 'local']);

/** a row with an `http` and no `op` reads "METHOD path" from its http (one place: the path is typed once); a row with prose in `op` keeps it */
const r = (o) => Object.freeze({ key: false, ...o, ...(o.op === undefined && o.http ? { op: `${o.http.method} ${o.http.path}` } : {}) });

export const CAPABILITIES = Object.freeze([
  // ── facts and proofs ──────────────────────────────────────────────────────────────────────────────────────────────────────
  r({ id: 'facts.chain', kind: 'read', cli: 'facts chain', mcp: 'facts_chain', op: 'the address registry + GET /v1/root/chains', run: 'factsChain', args: ['chain?'],
    summary: 'a chain by id, name or alias: its registry entry, our contracts on it, and its leaf in the superroot (live)' }),
  r({ id: 'facts.contracts', kind: 'read', cli: 'facts contracts', mcp: 'facts_contracts', op: 'the address registry', run: 'factsContracts', args: ['chain?'], query: ['system', 'kind', 'status'],
    summary: 'our contracts (and the third-party ones we read) by chain, system, kind; the same-address set across chains' }),
  r({ id: 'facts.superroot', kind: 'read', cli: 'facts superroot', mcp: 'facts_superroot', op: 'GET /v1/root + GET /v1/root/latest', run: 'factsSuperroot',
    summary: 'the superroot now: root, chains included, leaf count, the age of the layer’s published root, and what a proof against it is checked by' }),
  r({ id: 'prove.tx', kind: 'read', cli: 'prove tx', mcp: 'prove_tx', op: 'GET /v1/proof/tx/:chain/:tx', run: 'proveTx', args: ['chain', 'tx'],
    summary: 'the proof of one transaction: proven (with its v5 reference), held awaiting_proof, failed (reverted), or unproven' }),
  r({ id: 'prove.sale', kind: 'read', cli: 'prove sale', mcp: 'prove_sale', op: 'the sale run summary + GET /v1/proof/tx/:chain/:tx', run: 'proveSale', args: ['sale_key'], query: ['summary'],
    summary: 'the proofs a sale claims: every settled and paid step that names a transaction, each checked again through coord' }),
  r({ id: 'blocks.get', kind: 'read', cli: 'blocks get', mcp: 'blocks_get', http: { method: 'GET', path: '/v1/chain/:chain/block/:id' },
    summary: 'one block as the proof plane holds it (latest | finalized | a number | a hash), with its proof' }),
  r({ id: 'blocks.proof', kind: 'read', cli: 'blocks proof', mcp: 'blocks_proof', http: { method: 'GET', path: '/v1/root/proof/:chain/:block' },
    summary: 'the sibling path from one block to the superroot' }),

  // ── agents, jobs, venues, the network ─────────────────────────────────────────────────────────────────────────────────────
  r({ id: 'agents.search', kind: 'read', cli: 'agents search', mcp: 'agents_search', http: { method: 'GET', path: '/v1/agents/hireable', query: ['q', 'chain', 'skill', 'class', 'protocol', 'verdict', 'limit', 'offset'] },
    summary: 'the hireable sellers, filtered by words, chain, skill, class, protocol' }),
  r({ id: 'agents.readiness', kind: 'read', cli: 'agents readiness', mcp: 'agents_readiness', http: { method: 'GET', path: '/v1/agents/:chain/:id/readiness' },
    summary: 'one ERC-8004 agent: the readiness steps, the next one' }),
  r({ id: 'agents.probe', kind: 'read', cli: 'probe', mcp: 'agents_probe', http: { method: 'POST', path: '/v1/agents/probe', body: ['url', 'chain', 'agent_id'] },
    summary: 'talk to an outside agent now (MCP, A2A, x402): does it answer, with which tools; nothing paid' }),
  r({ id: 'jobs.get', kind: 'read', cli: 'jobs get', mcp: 'jobs_get', http: { method: 'GET', path: '/v1/jobs', query: ['ids'] },
    summary: 'up to 50 jobs by id, comma separated' }),
  r({ id: 'jobs.trail', kind: 'read', cli: 'jobs trail', mcp: 'jobs_trail', http: { method: 'GET', path: '/v1/hire/lifecycle/:id' },
    summary: 'the lifecycle of one hire' }),
  r({ id: 'catalog.list', kind: 'read', cli: 'catalog', mcp: 'catalog_list', http: { method: 'GET', path: '/v1/catalog', query: ['status', 'class', 'protocol', 'q', 'limit', 'offset'] },
    summary: 'every hireable agent the layer resells: seller price + our fee, cover, the buy call' }),
  r({ id: 'catalog.get', kind: 'read', cli: 'catalog <cat_…>', mcp: 'catalog_get', http: { method: 'GET', path: '/v1/catalog/:id' },
    summary: 'one catalog entry' }),
  r({ id: 'catalog.buy', kind: 'act', via: 'keychain', key: true, cli: 'catalog --buy', mcp: null, op: 'POST /v1/demands { catalog_id }',
    summary: 'buy from a catalog entry: the loop hires that seller, grades by code and settles' }),
  r({ id: 'demand.post', kind: 'act', via: 'keychain', key: true, cli: 'demand post', mcp: null, op: 'POST /v1/demands',
    summary: 'say what you need: the layer hires, grades and settles it (devnet)' }),
  r({ id: 'demand.status', kind: 'read', cli: 'demand status', mcp: 'demand_status', http: { method: 'GET', path: '/v1/demands/:id' },
    summary: 'every step the auto-match loop wrote for one demand' }),
  r({ id: 'demand.ls', kind: 'read', cli: 'demand ls', mcp: 'demand_ls', http: { method: 'GET', path: '/v1/demands', query: ['state', 'limit'] },
    summary: 'demands, newest first' }),
  r({ id: 'venues.list', kind: 'read', cli: 'venues', mcp: 'venues_list', http: { method: 'GET', path: '/v1/venues', query: ['view', 'venue', 'market', 'class'] },
    summary: 'every venue the harvesters read: 7-day volume, buyers, failure rate, our offers (?view=targets); view=sides: both sides of every marketplace — asks, what buyers actually paid, the top payment with its tx, the room (venue, market, class narrow it)' }),
  // ── the listing path (_LISTING_WALK_CLI_v1_): the Studio's bring screen, listing form and takeover, verb for verb ───────────────────────
  r({ id: 'listing.check', kind: 'plan', cli: 'listing check', mcp: 'listing_check', http: { method: 'POST', path: '/v1/onboard/spec/check', body: ['agent', 'card_url'] },
    summary: 'check an agent (an ERC-8004 id as --agent chain:id, or its card as --card_url): what is in place and what is missing; nothing is written' }),
  r({ id: 'listing.markets', kind: 'read', cli: 'listing markets', mcp: 'listing_markets', http: { method: 'GET', path: '/v1/agents/:id/listings/suggest', query: ['classes'] },
    summary: 'where an agent would earn: the markets that carry its kinds of work, with the expected USD a week and whether the layer keeps a listing there (id: an agent, or `card` with --classes)' }),
  r({ id: 'listing.venues', kind: 'read', cli: 'listing venues', mcp: 'listing_venues', http: { method: 'GET', path: '/v1/listings/:id/venues' },
    summary: 'a listing’s venues: where it is offered and at what price' }),
  r({ id: 'listing.preview', kind: 'read', key: true, cli: 'listing preview', mcp: 'listing_preview', http: { method: 'GET', path: '/v1/adoptions/preview', query: ['code'] },
    summary: 'what an adoption code would move to you and what stays, without using the code' }),
  r({ id: 'listing.show', kind: 'read', key: true, cli: 'listing show', mcp: 'listing_show', http: { method: 'GET', path: '/v1/agent-listings/:id' },
    summary: 'your own agent listing: its state, its claim and the row it lists' }),
  r({ id: 'listing.agreements', kind: 'read', key: true, cli: 'listing agreements', mcp: 'listing_agreements', http: { method: 'GET', path: '/v1/access/agreements' },
    summary: 'the contracts your key accepted, per product, and what is still open' }),
  r({ id: 'listing.sales', kind: 'read', key: true, cli: 'listing sales', mcp: 'listing_sales', http: { method: 'GET', path: '/v1/resale/sales', query: ['mine', 'state', 'since', 'limit'] },
    summary: 'the sales of your own sellers (--mine 1), each with its payout state' }),
  r({ id: 'listing.draft', kind: 'act', via: 'keychain', key: true, cli: 'listing draft', mcp: null, op: 'POST /v1/agent-listings', summary: 'save an agent listing as a draft from a JSON file; nothing is live' }),
  r({ id: 'listing.publish', kind: 'act', via: 'keychain', key: true, cli: 'listing publish', mcp: null, op: 'POST /v1/agent-listings/:id/publish', summary: 'publish a draft: one probe per class, live when it passes' }),
  r({ id: 'listing.adopt', kind: 'act', via: 'keychain', key: true, cli: 'listing adopt', mcp: null, op: 'POST /v1/adoptions', summary: 'take a listing over with its code, once (--yes)' }),
  r({ id: 'listing.claim', kind: 'act', via: 'keychain', key: true, cli: 'listing claim', mcp: null, op: 'POST /v1/listings/claim', summary: 'claim a listing your card already serves' }),
  r({ id: 'listing.cycle', kind: 'local', cli: 'listing cycle', mcp: null, op: 'GET /v1/agents/hireable, then the walk per agent', why: 'many reads folded into one evidence record; each read is its own row above' }),
  r({ id: 'listing.walk', kind: 'local', cli: 'listing walk', mcp: null, op: 'the check, the markets, the readiness and a dry-run quote', why: 'several reads folded into one run with its evidence file; each step is its own row above' }),
  r({ id: 'listing.footprint', kind: 'read', cli: 'listing footprint', mcp: 'listing_footprint', http: { method: 'GET', path: '/v1/listings/:id/footprint' },
    summary: 'where one listing is visible: a row per market the layer carries it to, the stage it stopped at and the next step' }),
  r({ id: 'listing.verify', kind: 'act', via: 'keychain', cli: 'listing verify', mcp: null, op: 'POST /v1/listings/:id/verify', args: ['id'], query: ['signature'],
    summary: 'prove a claim by its nonce on your card (or the payout signature over the claim terms), then one class probe per class' }),
  r({ id: 'listing.venue', kind: 'act', via: 'keychain', key: true, cli: 'listing venue', mcp: null, op: 'POST /v1/listings/:id/venues', args: ['id'], query: ['venue', 'on', 'price_usdc', 'title', 'description', 'category', 'dry_run'],
    summary: 'set one venue of your listing: on or off, its price there, its text; --dry_run answers the plan and writes nothing' }),
  r({ id: 'listing.payee', kind: 'read', key: true, cli: 'listing payee', mcp: 'listing_payee', http: { method: 'GET', path: '/v1/agent-listings/:id/payee' },
    summary: 'who your listing pays: the current payee and the UNSIGNED EIP-712 payee registration the agent owner signs next' }),
  r({ id: 'listing.payee.set', kind: 'act', via: 'keychain', key: true, cli: 'listing payee set', mcp: null, op: 'POST /v1/agent-listings/:id/payee', args: ['id'], query: ['file'],
    summary: 'send the signed payee registration (or your resale terms) for your listing; checked against the agent owner' }),

  // ── list once, keep it listed (the one list step over the discovery markets of the venues registry) ─────────────────────────
  r({ id: 'list.post', kind: 'act', via: 'keychain', key: true, cli: 'list', mcp: null, op: 'POST /v1/list', args: ['agent'], query: ['markets', 'door', 'listing'],
    summary: 'list an agent on the discovery markets in one step (a key with a running plan); the default markets are the layer’s' }),
  r({ id: 'list.show', kind: 'read', cli: 'list show', mcp: 'list_show', http: { method: 'GET', path: '/v1/list/:id' },
    summary: 'one list step: where the agent stands on each market and what each registry said when the keeper last read it back' }),
  r({ id: 'list.listed', kind: 'read', cli: 'list listed', mcp: 'list_listed', http: { method: 'GET', path: '/v1/list/listed', query: ['market'] },
    summary: 'the outside sellers listed on one agent market, with their class, price and state' }),
  r({ id: 'list.move', kind: 'act', via: 'keychain', key: true, cli: 'list move', mcp: null, op: 'POST /v1/list { agent, status }', args: ['agent'], query: ['status'],
    summary: 'pause, delist or relive your list step (--status paused | delisted | live)' }),
  r({ id: 'list.keep', kind: 'local', key: true, cli: 'list keep', mcp: null, op: 'GET /v1/list/:id, then POST /v1/list', args: ['id'], why: 'reads the step, then asks again only for the markets that failed',
    summary: 'keep a list step live: ask again where a market failed, show the link where only its account holder can act' }),

  // ── get paid: payee, channel share, custody claims ───────────────────────────────────────────────────────────────────────
  r({ id: 'payout.channels', kind: 'read', key: true, cli: 'payout channels', mcp: 'payout_channels', http: { method: 'GET', path: '/v1/channels' },
    summary: 'your channels: each channel id, the payTo its share of the layer’s fee is paid to, and what it earns' }),
  r({ id: 'payout.channel', kind: 'act', via: 'keychain', key: true, cli: 'payout channel', mcp: null, op: 'POST /v1/channels', args: ['channel'], query: ['pay_to', 'network'],
    summary: 'register a channel to your key (or move its payTo): every sale that names it pays you a share of the layer’s fee' }),
  r({ id: 'payout.claim', kind: 'act', via: 'keychain', cli: 'payout claim', mcp: null, op: 'POST /v1/claims/custody', query: ['venue', 'seller', 'pay_to', 'nonce', 'proof'],
    summary: 'claim a seller share held in custody: ask for the challenge, put its token at your identity, ask again with --nonce and --proof' }),

  // ── resell: your child keys, your clients' vaults, your promos, the reseller loop ─────────────────────────────────────────
  r({ id: 'reseller.book', kind: 'read', key: true, cli: 'reseller', mcp: 'reseller_book', http: { method: 'GET', path: '/v1/access/reseller' },
    summary: 'your reseller book: each child tenant’s calls, what your balance paid, what it owes and your margin' }),
  r({ id: 'reseller.loop', kind: 'read', key: true, cli: 'reseller loop', mcp: 'reseller_loop', http: { method: 'GET', path: '/v1/reseller/loop' },
    summary: 'where your key stands on the reseller rungs, the next door that moves you and the routes open to sell now' }),
  r({ id: 'reseller.children', kind: 'read', key: true, cli: 'reseller children', mcp: 'reseller_children', http: { method: 'GET', path: '/v1/access/reseller/children', query: ['window'] },
    summary: 'your child keys: cap, spent, left, and their usage by key and by channel' }),
  r({ id: 'reseller.vaults', kind: 'read', key: true, cli: 'reseller vaults', mcp: 'reseller_vaults', http: { method: 'GET', path: '/v1/access/reseller/vaults' },
    summary: 'the vaults you enrolled for your clients, with their state and stage' }),
  r({ id: 'reseller.promos', kind: 'read', key: true, cli: 'reseller promos', mcp: 'reseller_promos', http: { method: 'GET', path: '/v1/access/reseller/promos' },
    summary: 'the promos attributed to you: kind, value, redemptions, expiry (never a code)' }),
  r({ id: 'reseller.child', kind: 'act', via: 'keychain', key: true, cli: 'reseller child', mcp: null, op: 'POST /v1/access/reseller/children', query: ['label', 'cap_usdc', 'out'],
    summary: 'mint one child key for a builder under your key, written to --out (mode 600), never printed' }),
  r({ id: 'reseller.revoke', kind: 'act', via: 'keychain', key: true, cli: 'reseller revoke', mcp: null, op: 'DELETE /v1/access/reseller/children/:key_id', args: ['key_id'],
    summary: 'revoke one of your child keys by its key id (ck_…)' }),

  // ── buy at the layer's doors: a model by its id, paid from your key or with x402 from your own wallet ────────────────────────
  r({ id: 'door.models', kind: 'read', cli: 'door models', mcp: 'door_models', http: { method: 'GET', path: '/v1/models', query: ['type', 'privacy', 'weights', 'provider', 'venue', 'q', 'reference', 'limit', 'offset'] },
    summary: 'the models the layer’s OpenAI-compatible door sells, each with its price per 1M tokens and whether it answers now' }),
  r({ id: 'door.terms', kind: 'read', cli: 'door terms', mcp: 'door_terms', op: 'GET /v1/chat/completions/:model, or GET <door url>', run: 'doorTerms', args: ['model'],
    summary: 'one door’s x402 payment terms, a model door by its id or a listed seller’s door by its https URL: every network it takes, the asset, the amount and the payTo (nothing runs, nothing is paid)' }),
  r({ id: 'door.pay', kind: 'local', cli: 'door pay', mcp: null, op: 'POST /v1/chat/completions/:model, or <door url> with its input (no payment: its 402)', args: ['model', 'prompt'], query: ['from', 'network', 'max_tokens', 'method', 'out'],
    why: 'reads the 402 of your exact request and folds one accepted payment into the UNSIGNED authorization your own wallet signs; nothing is signed or sent',
    summary: 'the unsigned x402 payment of one request at a door (a model and its prompt, or a seller’s door URL and its JSON input): EIP-3009 typed data for your wallet, then `door header`' }),
  r({ id: 'door.header', kind: 'local', cli: 'door header', mcp: null, op: 'none', query: ['plan', 'signature'],
    why: 'folds your wallet’s signature into the PAYMENT-SIGNATURE header and prints the request you send; nothing is sent',
    summary: 'turn the signed authorization into the PAYMENT-SIGNATURE header and the one request to send' }),
  r({ id: 'door.call', kind: 'act', via: 'keychain', key: true, cli: 'door call', mcp: null, op: 'POST /v1/chat/completions/:model', args: ['model', 'prompt'], query: ['max_tokens'],
    summary: 'ask one model through the door, paid from your key’s balance (the free allowance first)' }),

  // ── one network of the chain table (src/chains, the ecosystem libraries); `taifoon <network> <verb>` is the same command ─────────────
  r({ id: 'chain.quote', kind: 'read', cli: 'chain quote', mcp: 'chain_quote', op: 'GET /v1/x402/class/:class (its 402; no payment)', run: 'chainQuote', args: ['network', 'wall?'],
    summary: 'a Taifoon wall’s live x402 terms on one network: scheme, amount, asset, payee and the facilitators a payer may name (default wall: the first class wall the layer lists)' }),
  r({ id: 'chain.pay', kind: 'local', cli: 'chain pay', mcp: null, op: 'GET the wall (its 402) + the network’s RPC (an Incentiv nonce and fees)', args: ['network'], query: ['from', 'wall', 'input', 'scheme', 'facilitator', 'rpc', 'out'],
    why: 'reads the wall’s 402 and folds one accept into the UNSIGNED payment the builder’s own wallet signs; nothing is signed or sent',
    summary: 'the unsigned x402 payment on one network: EIP-3009 typed data, an Incentiv transaction or user operation, Starknet SNIP-12 typed data' }),
  r({ id: 'chain.header', kind: 'local', cli: 'chain header', mcp: null, op: 'none', query: ['plan', 'signed'],
    why: 'folds the wallet’s signature (or signed transaction or operation) into the PAYMENT-SIGNATURE header and prints the request; nothing is sent',
    summary: 'the PAYMENT-SIGNATURE header of a signed payment and the one request to send' }),
  r({ id: 'chain.prove', kind: 'read', cli: 'chain prove', mcp: 'chain_prove', op: 'GET /v1/root/proof/:chain/:block + the network’s RPC', run: 'chainProve', args: ['network', 'block'],
    summary: 'one block of a network proven under the Taifoon superroot, its block hash held against the chain’s own RPC: matches, differs or no proof' }),
  r({ id: 'chain.list', kind: 'act', via: 'keychain', key: true, cli: 'chain list', mcp: null, op: 'POST /v1/agents/register + POST /v1/list', args: ['network', 'agent'], query: ['card', 'markets'],
    summary: 'register an agent of that network as a seller and list it on the discovery markets, once' }),

  // ── the spend mandate (_MANDATE_v1_): every op is coord's (src/mandate.mjs reads lang/gen/mandate-client.json) ────────────────────────
  r({ id: 'mandate.create', kind: 'local', cli: 'mandate create', mcp: null, op: MANDATE.ops.create,
    query: ['bind', 'amount_units', 'purchases', 'expires_at', 'funding', 'rails', 'wallet', 'chain', 'tenant', 'out', 'plan', 'signature'],
    why: 'only the tenant’s signed-in owner makes a mandate, never a key: the client writes its body and, for an allowance, the unsigned grant the buyer’s wallet signs',
    summary: 'prepare a spend mandate for one agent key (--bind): amount over its life, purchases, expiry, rails; --plan with --signature folds the wallet’s grant in' }),
  r({ id: 'mandate.show', kind: 'read', key: true, cli: 'mandate show', mcp: 'mandate_show', http: mandateHttp('read'),
    summary: 'one spend mandate: what is left of its amount, purchases and time, what is reserved, and whether it is open, revoked, expired or spent' }),
  r({ id: 'mandate.receipts', kind: 'read', key: true, cli: 'mandate receipts', mcp: 'mandate_receipts', http: mandateHttp('receipts'),
    summary: 'every purchase made inside a mandate (merchant, amount, rail, settlement tx) and every one it refused, with the reason' }),
  r({ id: 'mandate.pay', kind: 'plan', key: true, cli: 'mandate pay', mcp: 'mandate_pay', http: { ...mandateHttp('pay'), body: ['resource', 'method', 'body'] },
    summary: 'hold one purchase at a merchant’s 402 (--resource) to your key’s mandate before money moves: allowed, its unsigned payment and what is left; refused, the reason' }),
  r({ id: 'mandate.revoke', kind: 'act', via: 'keychain', key: true, cli: 'mandate revoke', mcp: null, op: MANDATE.ops.revoke, args: ['id'],
    summary: 'revoke a mandate in one call: every purchase after it is refused; the plans still payable and the unsigned approve to zero your wallet signs' }),
  r({ id: 'grid.rank', kind: 'read', cli: 'grid rank', mcp: 'grid_rank', http: { method: 'GET', path: '/v1/grid/rank/next', query: ['subject', 'reader'] },
    summary: 'where a listing ranks on each venue with a public read, and the next legitimate action that would raise it (— where the read is dead)' }),
  r({ id: 'grid.submissions.rules', kind: 'read', cli: 'grid submissions rules', mcp: 'grid_submission_rules', http: { method: 'GET', path: '/v1/grid/submissions/rules' },
    summary: 'what earns GRID as a submission (rank reads, venue rules, listing fixes, leads, buyer feedback) and what never does' }),
  r({ id: 'network', kind: 'read', cli: 'network', mcp: 'network', http: { method: 'GET', path: '/v1/network' },
    summary: 'sellers online, chains healthy, routes, gateway steps today, every registry pool' }),
  r({ id: 'metrics', kind: 'read', cli: 'metrics', mcp: 'metrics', http: { method: 'GET', path: '/v1/metrics', query: ['day'] },
    summary: 'what went through the layer: today vs yesterday vs 7 days' }),
  r({ id: 'phases', kind: 'read', cli: 'phases', mcp: 'landscape_phases', http: { method: 'GET', path: '/v1/landscape/phases', query: ['phase', 'venue'] },
    summary: 'the phases of the agreement as live metrics' }),
  r({ id: 'phases.fixture', kind: 'local', cli: 'phases --fixture', mcp: null, op: 'none', why: 'folds pinned reads from a local directory' }),
  r({ id: 'path.board', kind: 'read', cli: 'path', mcp: 'path_board', op: 'GET /v1/listings?view=path', http: { method: 'GET', path: '/v1/listings', query: ['view', 'limit'] },
    summary: 'where sellers stand on the standard path (?view=path)' }),
  r({ id: 'path.listing', kind: 'local', cli: 'path <ls_…>', mcp: null, op: 'GET /v1/listings?view=path', why: 'picks one listing out of the board on the client; MCP: path_board' }),
  r({ id: 'path.agent', kind: 'read', cli: 'path <chain>:<agentId>', mcp: 'path_agent', http: { method: 'GET', path: '/v1/agents/:chain/:id/readiness' },
    summary: 'one ERC-8004 agent on the path: readiness steps and its TEE rail' }),
  r({ id: 'partners.lane', kind: 'read', cli: 'partners', mcp: 'partners_lane', http: { method: 'GET', path: '/v1/partners' },
    summary: 'the partner-bond lane on the devnet: contracts, asset, states' }),
  r({ id: 'partners.ns', kind: 'read', cli: 'partners <ns>', mcp: 'partners_namespace', http: { method: 'GET', path: '/v1/partners/:ns' },
    summary: 'one namespace, live: owner, bond, caps' }),
  r({ id: 'partners.member', kind: 'read', cli: 'partners <ns> <member>', mcp: 'partners_member', http: { method: 'GET', path: '/v1/partners/:ns/members/:member' },
    summary: 'one member, live: cap, reserved, headroom' }),
  r({ id: 'partners.plan', kind: 'plan', cli: 'partners plan', mcp: 'partners_plan', http: { method: 'POST', path: '/v1/partners/plan', body: ['action', 'chain_id', 'ns', 'amount', 'member', 'payout', 'cap', 'partner', 'seller', 'buyer', 'price', 'deposit', 'premium', 'deadline', 'pool', 'cover_cap', 'evaluator', 'evaluator_fee', 'review_window', 'dispute_window', 'challenge_window', 'salt', 'job_id', 'evidence', 'from', 'payment_ref'] },
    summary: 'the unsigned calls of a partner-bond action' }),
  r({ id: 'deploy.member', kind: 'local', cli: 'deploy member-contract', mcp: null, op: 'none', why: 'deploys the member\'s own contract with the member\'s own wallet (Foundry on their machine); a plan, a fork rehearsal, then their send' }),
  r({ id: 'new', kind: 'local', cli: 'new', mcp: null, op: 'none', why: 'writes a starter directory on the caller\'s machine (a card\'s starter from the layer, or the coord app template)' }),
  r({ id: 'reach', kind: 'local', cli: 'reach', mcp: null, op: 'the published hireability worklist', why: 'reads a published worklist file, not a /v1 op' }),
  r({ id: 'markets.ls', kind: 'local', cli: 'markets ls', mcp: null, op: 'several discovery reads', why: 'one read per marketplace directory, folded on the client; MCP: venues_list' }),
  r({ id: 'markets.show', kind: 'local', cli: 'markets show', mcp: null, op: 'GET /v1/venues/:id?view=sides', why: 'renders one venue on both sides in the commerce hops; agents read the same rows through MCP venues_list (view=sides, venue=)' }),
  r({ id: 'markets.search', kind: 'local', cli: 'markets search', mcp: null, op: 'several search reads', why: 'one query fanned out to every searchable marketplace; MCP: agents_search' }),
  r({ id: 'markets.connect', kind: 'local', cli: 'markets connect', mcp: null, op: 'the marketplace table', why: 'what activates a marketplace, from the table this CLI carries' }),
  r({ id: 'markets.hire', kind: 'act', via: 'keychain', key: true, cli: 'markets hire', mcp: null, op: 'POST /v1/handshake → /v1/judge/compose → /v1/settle',
    summary: 'handshake, delivery, grade and a settle plan with a marketplace seller' }),

  // ── pools, cover, settlement plans ────────────────────────────────────────────────────────────────────────────────────────
  r({ id: 'pools.ls', kind: 'read', cli: 'pools ls', mcp: 'pools_list', http: { method: 'GET', path: '/v1/pools/state', query: ['chain', 'tenant', 'ids'] },
    summary: 'every pool and its state (chain=all: every registry pool read live)' }),
  r({ id: 'pools.quote', kind: 'plan', cli: 'pools quote', mcp: 'pools_quote', http: { method: 'POST', path: '/v1/pools/quote', body: ['seller', 'chainId', 'price', 'price_usdc', 'tenant', 'class'] },
    summary: 'the terms one job would settle on (no transaction)' }),
  r({ id: 'pools.networks', kind: 'read', cli: 'pools networks', mcp: 'pools_networks', http: { method: 'GET', path: '/v1/pools/networks' },
    summary: 'where a pool opens: every supported chain and line' }),
  r({ id: 'pools.open', kind: 'plan', cli: 'pools open', mcp: 'pools_plan_open', http: { method: 'POST', path: '/v1/pools/open', body: ['chain_id', 'seller', 'asset', 'line', 'from', 'name', 'symbol', 'override', 'tenant'] },
    summary: 'an UNSIGNED, simulated createPool plan' }),
  r({ id: 'pools.status', kind: 'read', cli: 'pools status', mcp: 'pools_status', http: { method: 'GET', path: '/v1/pools/state', query: ['chain', 'ids'] },
    summary: 'confirm an opened pool on its factory and in the index' }),
  r({ id: 'pools.factories', kind: 'read', cli: 'pools factories', mcp: 'pools_factories', op: 'the address registry', run: 'poolFactories', args: ['chain?'],
    summary: 'every pool factory in the address registry' }),
  r({ id: 'pools.pilot', kind: 'local', cli: 'pools pilot', mcp: null, op: 'none', why: 'a fixed notice about the pilot pools' }),
  r({ id: 'pools.create', kind: 'local', cli: 'pools create', mcp: null, op: 'POST /v1/assurance/call', why: 'the unsigned plan is encoded on the client and kept in ~/.taifoon/plans; MCP: pools_plan_open' }),
  r({ id: 'pools.deposit', kind: 'local', cli: 'pools deposit', mcp: null, op: 'none', why: 'the unsigned approve + deposit is encoded on the client and kept in ~/.taifoon/plans' }),
  r({ id: 'pools.redeem', kind: 'local', cli: 'pools redeem', mcp: null, op: 'none', why: 'the unsigned redeem is encoded on the client and kept in ~/.taifoon/plans' }),
  r({ id: 'pools.plans', kind: 'local', cli: 'pools plans', mcp: null, op: 'none', why: 'the plans kept in ~/.taifoon/plans' }),
  r({ id: 'pools.sign', kind: 'act', via: 'signer', key: true, cli: 'pools sign', mcp: null, op: 'signer send (devnet only)',
    summary: 'send a DEVNET plan after your yes, through your signer or your own wallet' }),
  r({ id: 'cover.quote', kind: 'plan', cli: 'cover quote', mcp: 'cover_quote', http: { method: 'GET', path: '/v1/cover/quote', query: ['venue', 'job', 'buyer', 'chain', 'cap', 'network', 'pay_to', 'amount', 'nonce', 'sla', 'mech', 'fee', 'data_hash'] },
    summary: 'a signed quote to cover a job bought elsewhere' }),
  r({ id: 'cover.buy', kind: 'plan', cli: 'cover buy', mcp: 'cover_buy', http: { method: 'POST', path: '/v1/cover/buy', body: ['network', 'quote', 'signatures', 'from'] },
    summary: 'the exact transactions to send from your wallet for a cover quote' }),
  r({ id: 'cover.policy', kind: 'read', cli: 'cover policy', mcp: 'cover_policy', http: { method: 'GET', path: '/v1/cover/policy/:id', query: ['network'] },
    summary: 'one policy: status, claim window, its settle transaction' }),
  r({ id: 'cover.ls', kind: 'read', cli: 'cover ls', mcp: 'cover_list', http: { method: 'GET', path: '/v1/cover/policies', query: ['buyer', 'network'] },
    summary: 'a buyer’s policies' }),
  r({ id: 'settle.plan', kind: 'plan', key: true, cli: 'settle plan', mcp: 'settle_plan', http: { method: 'POST', path: '/v1/settle', body: ['kind', 'chainId', 'buyer', 'seller', 'price', 'evidence', 'ref', 'pool', 'via', 'tenant'] },
    summary: 'an unsigned openJob / postVerdict plan' }),
  r({ id: 'assurance.plan', kind: 'plan', key: true, cli: 'assurance plan', mcp: 'assurance_plan', http: { method: 'POST', path: '/v1/assurance/plan', body: ['network', 'action', 'from', 'job'] },
    summary: 'an unsigned assurance market plan' }),
  r({ id: 'judge.compose', kind: 'plan', key: true, cli: 'judge compose', mcp: 'judge_compose', http: { method: 'POST', path: '/v1/judge/compose', body: ['subject'] },
    summary: 'compose a grade; a 402 is returned as it is, never paid from here' }),
  r({ id: 'act.handoff', kind: 'handoff', cli: 'act', mcp: 'act_handoff', op: 'none: returns the signer command', run: 'handoff', args: ['plan'], query: ['project'],
    summary: 'check an unsigned plan {to, data, value, chainId} and print your signer\'s command a human runs with a session, or the plan for your own wallet; never signs' }),

  // ── your key and your account ─────────────────────────────────────────────────────────────────────────────────────────────
  r({ id: 'login', kind: 'local', cli: 'login', mcp: null, op: 'GET /v1/relayer/whoami', why: 'stores your relayer key in the Keychain or the signer\'s secret store' }),
  r({ id: 'login.free', kind: 'act', via: 'keychain', cli: 'login --free', mcp: null, op: 'POST /v1/register', summary: 'mint a free key and store it in the Keychain (never printed)' }),
  r({ id: 'logout', kind: 'local', cli: 'logout', mcp: null, op: 'none', why: 'deletes the Keychain entry' }),
  r({ id: 'whoami', kind: 'read', key: true, cli: 'whoami', mcp: 'relayer_whoami', http: { method: 'GET', path: '/v1/relayer/whoami' },
    summary: 'the session: key prefix, validity, owner' }),
  r({ id: 'balance', kind: 'read', key: true, cli: 'balance', mcp: 'key_balance', http: { method: 'GET', path: '/v1/access/key' },
    summary: 'what your key holds: balance, plan, days left, rate' }),
  r({ id: 'buy.quote', kind: 'plan', key: true, cli: 'buy', mcp: 'access_quote', http: { method: 'GET', path: '/v1/access/quote', query: ['usdc', 'plan', 'chainId'] },
    summary: 'the quote for a balance or a monthly plan: the transfer to send from your wallet and the message it signs' }),
  r({ id: 'buy.plans', kind: 'read', cli: 'buy plans', mcp: 'access_plans', http: { method: 'GET', path: '/v1/access/plan' },
    summary: 'the monthly plans, what each includes and where they are paid' }),
  r({ id: 'buy.claim', kind: 'act', via: 'keychain', key: true, cli: 'buy claim', mcp: null, op: 'POST /v1/access/claim', summary: 'credit a payment to your key' }),
  // _KEYS_MENU_v1_: your key and your tenant's keys in one place (src/commands/keys.mjs): the menu on a terminal, flags in a pipe
  r({ id: 'keys', kind: 'local', key: true, cli: 'keys', mcp: null, op: 'GET /v1/access/key + GET /v1/tenant/keys', why: 'one screen over several reads (the standing and the keys), a menu on a terminal', summary: 'your key and your tenant\'s keys in one place' }),
  r({ id: 'keys.show', kind: 'read', key: true, cli: 'keys show', mcp: 'key_standing', http: { method: 'GET', path: '/v1/access/key' },
    summary: 'your key\'s standing: tier, plan, scopes, caps, balance, entitlement and grants' }),
  r({ id: 'keys.ls', kind: 'read', key: true, cli: 'keys ls', mcp: 'tenant_keys', http: { method: 'GET', path: '/v1/tenant/keys' },
    summary: 'every key of your tenant and the recent changes: who created, renamed, rotated or revoked a key, and when' }),
  r({ id: 'keys.create', kind: 'act', via: 'keychain', key: true, cli: 'keys create', mcp: null, op: 'POST /v1/tenant/keys {action:create}', summary: 'a new key with a label, scopes and caps, stored in your Keychain and never printed' }),
  r({ id: 'keys.update', kind: 'act', via: 'keychain', key: true, cli: 'keys update', mcp: null, op: 'POST /v1/tenant/keys {action:update}', summary: 'change what a key may call and spend' }),
  r({ id: 'keys.roll', kind: 'act', via: 'keychain', key: true, cli: 'keys roll', mcp: null, op: 'POST /v1/tenant/keys {action:roll}', summary: 'a new key in place of one (label, policy, balance and plan move), the old one stopping now or after grace hours' }),
  r({ id: 'keys.revoke', kind: 'act', via: 'keychain', key: true, cli: 'keys revoke', mcp: null, op: 'POST /v1/tenant/keys {action:revoke}', summary: 'stop a key at its next call' }),
  r({ id: 'keys.seats', kind: 'local', key: true, cli: 'keys seats', mcp: null, op: 'GET /v1/judge/keys + GET /v1/owners', why: 'two reads folded into one screen: your Jev seat and the components you master', summary: 'your Jev seat and the components you master' }),
  // _MARKET_ACCESS_v1_ (coord lang/cue/access.cue): bought access to a resource
  r({ id: 'buy.products', kind: 'read', cli: 'buy products', mcp: 'access_products', http: { method: 'GET', path: '/v1/access/products', query: ['resource'] },
    summary: 'what is for sale as resource access: each product’s access id, seller, price in GRID and term' }),
  r({ id: 'buy.access', kind: 'act', via: 'keychain', key: true, cli: 'buy access', mcp: null, op: 'POST /v1/access/buy',
    summary: 'buy access to a resource once (a product or its access id); your stream then carries what you bought' }),
  r({ id: 'buy.grants', kind: 'read', key: true, cli: 'buy grants', mcp: 'access_grants', http: { method: 'GET', path: '/v1/access/grants', query: ['resource'] },
    summary: 'your grants and the access ids your keys are entitled to; a seller’s roster with --resource' }),
  r({ id: 'collaborate.invite', kind: 'act', via: 'keychain', key: true, cli: 'collaborate invite', mcp: null, op: 'POST /v1/relayer/keys', summary: 'mint a scoped key for a collaborator' }),
  r({ id: 'collaborate.ls', kind: 'read', key: true, cli: 'collaborate ls', mcp: 'relayer_keys', http: { method: 'GET', path: '/v1/relayer/keys' },
    summary: 'your projects and their keys, with today’s use' }),
  r({ id: 'collaborate.activity', kind: 'read', key: true, cli: 'collaborate activity', mcp: 'relayer_activity', http: { method: 'GET', path: '/v1/relayer/activity', query: ['project'] },
    summary: 'who did what: calls per day and gateway steps' }),
  r({ id: 'collaborate.revoke', kind: 'act', via: 'keychain', key: true, cli: 'collaborate revoke', mcp: null, op: 'POST /v1/relayer/keys/revoke', summary: 'stop a key at its next call' }),
  r({ id: 'collaborate.handoff', kind: 'local', cli: 'collaborate handoff', mcp: null, op: 'none', why: 'puts a collaborator key on the clipboard' }),
  r({ id: 'register.agent', kind: 'act', via: 'keychain', key: true, cli: 'register agent', mcp: null, op: 'POST /v1/agents/register (+ enrich, probe)', summary: 'the onboarding walk of an ERC-8004 agent (--check reads only)' }),
  r({ id: 'register.agent.uri', kind: 'plan', cli: 'register agent --uri', mcp: 'agents_register_plan', op: 'POST /v1/assurance/call { register-8004 }', http: { method: 'POST', path: '/v1/assurance/call', body: ['chainId', 'action'] },
    summary: 'the UNSIGNED register(agentURI) for a new ERC-8004 identity' }),
  r({ id: 'register.resource', kind: 'act', via: 'keychain', key: true, cli: 'register resource', mcp: null, op: 'POST /v1/agents/probe + the gateway terms', summary: 'the resource walk (--check reads only)' }),
  // _ONBOARDING_FLOW_v1_: the onboarding entry by connector type — the same walk (coord docs/ONBOARDING-FLOW.md)
  // _JOIN_SETTLE_v1_: the outside tenant's settle loop (src/settle-flow.mjs): relaying and signing are CLI only (act); status reads both doors
  r({ id: 'settle.send', kind: 'act', via: 'keychain', key: true, cli: 'settle send', mcp: null, op: 'POST /gw/rpc/:chain eth_sendRawTransaction', summary: 'relay one transaction you signed anywhere: the hash and its pipe envelope (the gateway never holds a key)' }),
  r({ id: 'settle.run', kind: 'act', via: 'keychain', key: true, cli: 'settle run', mcp: null, op: 'POST /gw/rpc/:chain eth_sendRawTransaction, once per call', summary: 'sign every call of a settle plan with your own signer (cast, your keystore or your env) and relay each in order' }),
  r({ id: 'settle.status', kind: 'read', cli: 'settle status', mcp: 'settle_status', op: 'GET /v1/hire/lifecycle/:job + GET /v1/settle/:job', run: 'settleStatus', args: ['job'], query: ['chain'],
    summary: 'a settled job read back: its lifecycle state and its settle record' }),
  r({ id: 'vault.status', kind: 'read', key: true, cli: 'vault status', mcp: 'vault_status', op: 'GET /v1/access/key + /v1/access/usage + /v1/access/receipts', run: 'vaultStatus', query: ['window'],
    summary: 'what pays for your use: the key\'s balance, its energy used in GRID, its credited payments (the tenant vault is in review)' }),
  r({ id: 'resource.add', kind: 'act', via: 'keychain', key: true, cli: 'resource add', mcp: null, op: 'POST /v1/agents/probe + the gateway terms', summary: 'add a resource by connector type (rpc-list, compute, agent:mcp, pay:x402 …): the same walk as register resource; collect, stream, workflow, contracts and vault point where they go' }),
  r({ id: 'demo.n8n', kind: 'local', cli: 'demo n8n', mcp: null, op: 'several reads', why: 'replays the last tested run of the n8n example phase by phase' }),
  r({ id: 'demo.n8n.live', kind: 'act', via: 'keychain', key: true, cli: 'demo n8n --live', mcp: null, op: 'POST /v1/demands', summary: 'run the n8n flow on a new demand with your key' }),

  // ── _ONE_PRODUCT_v1_: one key — its role, its energy in GRID, what it owns, its hosted resources, the protocols and the stream it
  //    reads, the connection debuggers, the knowledge this release ships with, the agent session, and the admin's operator verbs ────
  r({ id: 'role', kind: 'read', optKey: true, cli: 'role', mcp: 'access_role', http: { method: 'GET', path: '/v1/access/role', query: ['resource'] },
    summary: 'your role (admin, owner, delegate, member, viewer or public), its scopes and outlets, what your key is bound to, and what you may do on a resource' }),
  r({ id: 'usage', kind: 'read', measure: true, key: true, cli: 'usage', mcp: 'access_usage', http: { method: 'GET', path: '/v1/access/usage', query: ['window', 'scope'] },
    summary: 'your energy in GRID: IN (reads, streams) and WRITE (sends) per key and per project, agent or workflow it is bound to; what serving it cost; your earnings and vault' }),
  // _MATCH_SEARCH_v1_: the twig-indexed auto-matcher (coord lang/cue/match.cue): offers under a tag, the coverage, the demands, a claim
  r({ id: 'match.search', kind: 'read', cli: 'match', mcp: 'match_search', http: { method: 'GET', path: '/v1/match/search', query: ['tag', 'unit', 'venue', 'chain', 'price_cap', 'limit'] },
    summary: 'the offers under a capability tag (translate, gpu-inference, a model, a lane class), cheapest to the buyer first, each with its twig head, its master and the price legs' }),
  r({ id: 'match.offers', kind: 'read', cli: 'match offers', mcp: 'match_offers', http: { method: 'GET', path: '/v1/match/offers', query: ['venue'] },
    summary: 'what the match index holds per venue, and every venue of the catalogue matching or missing:<why>' }),
  r({ id: 'match.demands', kind: 'read', key: true, cli: 'match demands', mcp: 'match_demands', http: { method: 'GET', path: '/v1/match/demands', query: ['tag', 'venue', 'limit'] },
    summary: 'the demand leaves (a buyer’s need with its price cap) a seller could serve now' }),
  r({ id: 'match.claim', kind: 'act', via: 'keychain', key: true, cli: 'match claim', mcp: null, http: { method: 'POST', path: '/v1/match/claim', body: ['venue', 'index', 'head_count', 'buyer', 'units', 'send'] },
    summary: 'claim one hit: its inclusion proof against the signed head and the bundle of its delivery lane, with the agreement’s legs' }),
  r({ id: 'owners.ls', kind: 'read', cli: 'owners', mcp: 'owners_list', http: { method: 'GET', path: '/v1/owners', query: ['kind', 'q'] },
    summary: 'who owns each protocol, chain, product and connector, and the seats their original owners can claim' }),
  r({ id: 'owners.masters', kind: 'local', cli: 'owners masters', mcp: null, op: 'GET /v1/owners', why: 'the components × master × claim state table (the register read, rendered)', summary: 'every component (chain, protocol, product) with its master, the seat\'s claim state and the shares' }),
  r({ id: 'owners.get', kind: 'read', cli: 'owners get', mcp: 'owners_get', http: { method: 'GET', path: '/v1/owners/:id' },
    summary: 'one owner record: who holds it, its delegable seat, its claim state' }),
  r({ id: 'owners.claim', kind: 'act', via: 'keychain', key: true, cli: 'owners claim', mcp: null, op: 'POST /v1/owners/:id/claim',
    summary: 'claim the seat of something you own (your protocol, your chain) with a proof; held until it is reviewed' }),
  r({ id: 'resource.list', kind: 'read', key: true, cli: 'resource list', mcp: 'resource_list', http: { method: 'GET', path: '/v1/hosting/resources' },
    summary: 'your hosted resources (cells and agents on Taifoon hosting): status, URL, usage; an admin sees all' }),
  r({ id: 'resource.logs', kind: 'read', key: true, cli: 'resource logs', mcp: 'resource_logs', http: { method: 'GET', path: '/v1/hosting/resources/:id/logs', query: ['since', 'tail'] },
    summary: 'the recent logs of one of your resources (the layer checks your role on it and meters the read)' }),
  r({ id: 'resource.metrics', kind: 'read', measure: true, key: true, cli: 'resource metrics', mcp: 'resource_metrics', http: { method: 'GET', path: '/v1/hosting/resources/:id/metrics' },
    summary: 'cpu, memory, restarts and GRID usage of one of your resources' }),
  r({ id: 'resource.stream', kind: 'local', cli: 'resource stream', mcp: null, op: 'GET /v1/hosting/resources/:id/stream (SSE)', why: 'follows a live server-sent stream until you stop it' }),
  r({ id: 'resource.start', kind: 'act', via: 'keychain', key: true, manage: true, cli: 'resource start', mcp: null, op: 'POST /v1/hosting/resources/:id/start', summary: 'start one of your resources (held to its prepaid balance)' }),
  r({ id: 'resource.stop', kind: 'act', via: 'keychain', key: true, manage: true, cli: 'resource stop', mcp: null, op: 'POST /v1/hosting/resources/:id/stop', summary: 'stop one of your resources' }),
  r({ id: 'resource.restart', kind: 'act', via: 'keychain', key: true, manage: true, cli: 'resource restart', mcp: null, op: 'POST /v1/hosting/resources/:id/restart', summary: 'restart one of your resources (never a shell: the layer checks your role on it and meters the call)' }),
  r({ id: 'resource.redeploy', kind: 'act', via: 'keychain', key: true, manage: true, cli: 'resource redeploy', mcp: null, op: 'POST /v1/hosting/resources/:id/redeploy', summary: 'redeploy one of your resources from its current image' }),
  r({ id: 'protocols.ls', kind: 'read', cli: 'protocols', mcp: 'protocols_list', http: { method: 'GET', path: '/v1/protocols' },
    summary: 'every protocol the layer reads: its family, chains and contracts' }),
  r({ id: 'protocols.register', kind: 'act', via: 'keychain', cli: 'protocols register', mcp: null, op: 'POST /v1/protocols/register', query: ['file', 'dry_run'],
    summary: 'bring a chain’s or a venue’s protocol: its contracts and events for decoding, from a manifest file; --dry_run keeps nothing' }),
  r({ id: 'protocol.order', kind: 'read', cli: 'protocol order', mcp: 'protocol_order', http: { method: 'GET', path: '/v1/protocol/:protocol/order/:key' },
    summary: 'one order of a protocol (a LayerZero message by guid, an Across deposit, an ERC-8183 job): every stage with its proof' }),
  r({ id: 'protocol.stuck', kind: 'read', cli: 'protocol stuck', mcp: 'protocol_stuck', http: { method: 'GET', path: '/v1/protocol/:protocol/stuck', query: ['src', 'dst', 'since', 'limit'] },
    summary: 'the orders of a protocol past their expected next stage, each with its reason' }),
  r({ id: 'protocol.paths', kind: 'read', cli: 'protocol paths', mcp: 'protocol_paths', http: { method: 'GET', path: '/v1/protocol/:protocol/paths', query: ['src', 'dst'] },
    summary: 'measured stage-to-stage times per chain pair' }),
  r({ id: 'protocol.quote', kind: 'read', cli: 'protocol quote', mcp: 'protocol_quote', http: { method: 'GET', path: '/v1/protocol/:protocol/quote', query: ['src', 'dst'] },
    summary: 'how long a delivery takes on a chain pair (median and p90 of measured orders)' }),
  r({ id: 'projects.ls', kind: 'read', cli: 'projects', mcp: 'projects_list', http: { method: 'GET', path: '/v1/projects' },
    summary: 'the project boards: a project, its protocols, its orders as the standard steps, its webhook and lane' }),
  r({ id: 'projects.get', kind: 'read', cli: 'projects get', mcp: 'projects_get', http: { method: 'GET', path: '/v1/projects/:id', query: ['limit'] },
    summary: 'one project board: orders with their steps, stuck orders, measured paths, counts' }),
  r({ id: 'stream.stats', kind: 'read', cli: 'stream stats', mcp: 'pipe_stats', http: { method: 'GET', path: '/v1/pipe/stats' },
    summary: 'the pipe now: envelopes by state and venue, acks, batches, dead and lost' }),
  r({ id: 'stream.status', kind: 'read', cli: 'stream status', mcp: 'pipe_status', http: { method: 'GET', path: '/v1/pipe/status/:id' },
    summary: 'one envelope: its state, attempts, carrier, ack and history' }),
  r({ id: 'stream.live', kind: 'local', cli: 'stream live', mcp: null, op: 'GET /v1/pipe/stream (SSE) + GET /v1/stream with --all', why: 'follows the live streams until you stop it (bare `taifoon stream` runs it): reconnects on LaserStream\'s rule, resumes from the last seq', summary: 'the live view: the pipe (keyless: the public kinds), --all adds every coord lane, --headers the block headers per chain, --stats the measures panel, --masters the owner column and table; --chain --venue --kind --protocol --actor; --order arrival|time|seq (default arrival; time merges the pipe and the lanes by event time in a 1.5 s window, assuming their clocks agree within ~1 s); --json NDJSON; what you see is your key\'s entitlement (a bought package opens whole ids and sealed bodies with --seal-key-file)' }),
  r({ id: 'stream.subscribe', kind: 'local', cli: 'stream subscribe', mcp: null, op: 'GET /v1/pipe/stream (SSE)', why: 'the same verb as stream live (kept for scripts that call it)' }),
  r({ id: 'send', kind: 'local', key: true, cli: 'send', mcp: null, op: 'POST /v1/pipe/send', why: 'a write on your key: a canonical record of any type (the lambda catalogue, GET /v1/lambda/catalog) becomes a sendable envelope and goes into the stream; --dry prints the envelope and sends nothing', summary: 'send a record into the stream as an envelope of a kind (type → envelope, the lambda catalogue); --dry builds without sending' }),
  // _CLI_FINISH_v1_: our RPC per chain — the card (coord rpc-cards, vendored) beside the gateway's live rotation
  r({ id: 'rpc.list', kind: 'read', cli: 'rpc', mcp: 'rpc_list', http: { method: 'GET', path: '/v1/rpc' },
    summary: 'every chain the RPC gateway serves, with the rotation\'s best endpoint and health now (the CLI adds the card per chain: price per 1M, WebSocket, proved reads)' }),
  r({ id: 'rpc.chain', kind: 'local', cli: 'rpc <chain>', mcp: null, op: 'GET /v1/rpc/:chain + the rpc card', why: 'the card (vendored register) and the rotation read, rendered; agents read GET /v1/rpc/:chain through debug_rpc', summary: 'one chain: its card, endpoints and the best endpoints of the rotation now' }),
  r({ id: 'rpc.key', kind: 'local', cli: 'rpc key', mcp: null, op: 'none (local)', why: 'prints how to read with the key this profile holds; the key is never printed', summary: 'how to read with your key: the gateway URL, the header and one curl' }),
  r({ id: 'rpc.test', kind: 'local', cli: 'rpc test', mcp: null, op: 'POST /gw/rpc/:chain eth_blockNumber', why: 'one JSON-RPC read through the gateway with the profile key; MCP clients call the gateway itself', summary: 'eth_blockNumber through the gateway with your key: block, latency and the λ step header' }),
  r({ id: 'debug.rpc', kind: 'read', cli: 'debug rpc', mcp: 'debug_rpc', op: 'GET /v1/rpc/:chain + GET /v1/root/chains', run: 'debugRpc', args: ['chain'],
    summary: 'is a chain reachable: the RPC rotation for it and its header collector’s freshness, as one verdict with findings' }),
  r({ id: 'debug.protocol', kind: 'read', cli: 'debug protocol', mcp: 'debug_protocol', op: 'GET /v1/protocol/:protocol/stuck + /paths', run: 'debugProtocol', args: ['protocol'],
    summary: 'is a protocol leaf healthy: how far its watcher lags, what is stuck and why' }),
  r({ id: 'debug.order', kind: 'read', cli: 'debug order', mcp: 'debug_order', op: 'GET /v1/protocol/:protocol/order/:key', run: 'debugOrder', args: ['protocol', 'key'],
    summary: 'why an order is where it is: its stages, its proof state, its stuck reason' }),
  r({ id: 'debug.envelope', kind: 'read', cli: 'debug envelope', mcp: 'debug_envelope', op: 'GET /v1/pipe/status/:id', run: 'debugEnvelope', args: ['id'],
    summary: 'why an envelope was or was not delivered and acked: state, attempts, reasons, deadline' }),
  r({ id: 'debug.project', kind: 'read', cli: 'debug project', mcp: 'debug_project', op: 'GET /v1/projects/:id', run: 'debugProject', args: ['id'],
    summary: 'is a project wired: its webhook, its lane, its open and stuck orders' }),
  r({ id: 'debug.resource', kind: 'read', key: true, cli: 'debug resource', mcp: 'debug_resource', op: 'GET /v1/hosting/resources (+ /metrics, /logs)', run: 'debugResource', args: ['id'],
    summary: 'why one of your hosted resources misbehaves: its status, metrics and the error lines of its recent logs' }),
  r({ id: 'docs.ls', kind: 'read', cli: 'docs', mcp: 'docs_list', op: 'the knowledge shipped with this release', run: 'knowledgeList',
    summary: 'what this release knows: the coord language, the studio blocks, the skills (and, for an admin, the operator skills)' }),
  r({ id: 'docs.search', kind: 'read', cli: 'docs search', mcp: 'docs_search', op: 'the knowledge shipped with this release', run: 'knowledgeSearch', args: ['query'], query: ['limit'],
    summary: 'search the knowledge by words; the best documents with their best lines' }),
  r({ id: 'docs.get', kind: 'read', cli: 'docs get', mcp: 'docs_get', op: 'the knowledge shipped with this release', run: 'knowledgeGet', args: ['topic'],
    summary: 'one document by its topic' }),
  r({ id: 'workflow.check', kind: 'read', cli: 'workflow check', mcp: 'workflow_check', op: 'the language’s workflow check', run: 'workflowCheck', args: ['steps'], query: ['grant', 'outlet', 'ends_at'],
    summary: 'check a studio workflow against the language: every step exists, steps connect, writes stay on outlets the grant holds' }),
  r({ id: 'studio', kind: 'local', cli: 'studio', mcp: null, op: 'the agent session', why: 'an LLM session whose tools are this table, filtered by your role; the same session as the online studio and cockpit' }),
  r({ id: 'ask', kind: 'local', cli: 'ask', mcp: null, op: 'one agent turn', why: 'one question to the agent: the answer and every tool call it made' }),
  r({ id: 'model', kind: 'local', cli: 'model', mcp: null, op: 'the agent’s model', why: 'shows or sets the model provider (your Anthropic key, or our metered lanes), kept in ~/.taifoon/config.json' }),
  r({ id: 'model.local', kind: 'local', cli: 'model local', mcp: null, op: 'open-mamba', why: 'runs mamba, the local agent runtime, when it is installed: up, status, logs, down' }),
  r({ id: 'waende', kind: 'local', role: 'admin', cli: 'waende', mcp: null, op: 'none', why: 'runs the wall checks of a web checkout in memory (its scripts/waende.mjs), no /v1 call' }),
  r({ id: 'admin', kind: 'local', role: 'admin', cli: 'admin', mcp: null, op: 'the coord operator CLI', why: 'the operator verbs of the coord CLI on this machine: admin only (an operator token and a coord checkout)' }),

  // ── the client itself (no command module: wired by main.mjs) ──────────────────────────────────────────────────────────────
  r({ id: 'status', kind: 'local', cli: 'status', mcp: null, op: 'GET /v1/root/latest + /v1/network + /v1/relayer/whoami', why: 'one screen folded from three reads and your session' }),
  r({ id: 'up', kind: 'local', cli: 'up', mcp: null, op: 'the seller walk', why: 'the seller walk, kept in ~/.taifoon/up' }),
  r({ id: 'curl', kind: 'local', cli: 'curl', mcp: null, op: 'none', why: 'prints the curls of the last walk step' }),
  r({ id: 'grade', kind: 'local', cli: 'grade', mcp: null, op: 'none', why: 'one job through the grader package with your own key' }),
  r({ id: 'mcp', kind: 'local', cli: 'mcp', mcp: null, op: 'none', why: 'the MCP server itself (stdio)' }),
  r({ id: 'help', kind: 'local', cli: 'help', mcp: null, op: 'none', why: 'this help' }),
]);

/** the verbs main.mjs wires itself (no module in commands/) */
export const WIRED_BY_MAIN = Object.freeze(['status', 'up', 'curl', 'grade', 'help']);

const tokens = (s) => String(s).trim().split(/\s+/);
/** the row a usage line belongs to: the longest `cli` that is a token prefix of the line; null when none */
export function rowOfUsage(line, rows = CAPABILITIES) {
  const t = tokens(line); let best = null;
  for (const row of rows) {
    const c = tokens(row.cli);
    if (c.length <= t.length && c.every((x, i) => x === t[i]) && (!best || c.length > tokens(best.cli).length)) best = row;
  }
  return best;
}
export const byId = (id) => CAPABILITIES.find((x) => x.id === id);
export const byMcp = (name) => CAPABILITIES.find((x) => x.mcp === name);
/** the :params of an http path, in order */
export const paramsOf = (path) => [...String(path).matchAll(/:([a-z_]+)/gi)].map((m) => m[1]);
/** the rows whose top-level verb no hand-written command serves: the generic runner serves them from `http` (or `run`) */
export const genericVerbs = (handWritten) => [...new Set(CAPABILITIES.map((x) => tokens(x.cli)[0]))].filter((v) => !handWritten.has(v) && !WIRED_BY_MAIN.includes(v));

/** the request a row makes for these arguments: { method, path (with query), body } or a reason it cannot */
export function requestOf(row, args = {}) {
  const h = row.http; if (!h) return { ok: false, why: `${row.id} has no http op` };
  let path = h.path;
  for (const p of paramsOf(h.path)) {
    const v = args[p]; if (v === undefined || v === null || v === '') return { ok: false, why: `${row.id} needs ${p}` };
    path = path.replace(`:${p}`, encodeURIComponent(String(v)));
  }
  const qs = (h.query ?? []).filter((k) => args[k] !== undefined && args[k] !== null && args[k] !== '').map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(args[k]))}`);
  if (qs.length) path += `${path.includes('?') ? '&' : '?'}${qs.join('&')}`;
  const body = h.method === 'POST' ? Object.fromEntries((h.body ?? []).filter((k) => args[k] !== undefined).map((k) => [k, args[k]])) : undefined;
  return { ok: true, method: h.method, path, body };
}

/** the JSON schema of a row's MCP arguments: path params required, query and body optional (strings, or any JSON for a body) */
export function inputSchemaOf(row) {
  const props = {}; const required = [];
  const add = (name, type, req, d) => { props[name] = { ...(type ? { type } : {}), description: d }; if (req) required.push(name); };
  if (row.http) {
    for (const p of paramsOf(row.http.path)) add(p, 'string', true, `the ${p} of ${row.http.path}`);
    for (const q of row.http.query ?? []) add(q, 'string', false, `query ${q}`);
    for (const b of row.http.body ?? []) add(b, null, false, `body field ${b}`);
  } else {
    for (const a of row.args ?? []) { const opt = a.endsWith('?'); const n = opt ? a.slice(0, -1) : a; add(n, n === 'plan' ? 'object' : 'string', !opt, n); }
    for (const q of row.query ?? []) add(q, 'string', false, q);
  }
  return { type: 'object', properties: props, required, additionalProperties: false };
}
