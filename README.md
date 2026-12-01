# VeriFact — pay-per-fact oracle agent on Concordium testnet

**One verified live fact per x402 payment. The buyer checks the seller in the
CIS-8004 Agent Registry *before* it pays — and refuses to pay an unregistered
or tampered seller. The network fee is sponsored, so the buyer only ever pays
for the fact itself.**

Built for the **Concordium x Encode "Trusted Agents" Hackathon**
(submissions close **9 Dec 2026 23:59 UTC** = 10 Dec 06:59 WIB).
Solo entry by [@URSAprotocol](https://x.com/URSAprotocol) (GitHub: edanteuu).

## The concept in three sentences

A seller agent sells one verified live fact per payment — the current testnet
block height, the live CCD price, or the live number of registered agents —
for 0.01 test CCD over the x402 `exact` scheme on Concordium testnet. Before
paying, the buyer agent fetches the seller's Agent Card, recomputes its
SHA-256, and checks the seller's CIS-8004 registration and badge status —
on-chain state, read via the Agent Registry indexer and badge-check service;
a mismatch or a missing registration aborts the purchase. Every sale settles in a sponsored
V1 transaction (a third account, the facilitator, pays the network fee) and
leaves two audit trails — the on-chain settlement transaction (CCDExplorer
link) and a signed receipt in a local append-only JSONL log — so every fact
ever sold is attributable after the fact (EU AI Act Art. 12 angle).

## Concordium components used

| Component | How VeriFact uses it |
|---|---|
| **Agent Registry (CIS-8004)** — testnet `<12802,0>` | Seller registers its Agent Card on-chain (`register`), anchors the card hash (`setAgentURI`); buyer verifies registration + badge before paying |
| **x402 payments** — `exact` scheme, CAIP-2 `ccd:4221332d34e1694168c2a0c0b3fd0f27` | 0.01 test CCD per fact; seller serves a `402 Payment Required` with the exact requirements |
| **Sponsored transactions (V1)** | A self-hosted facilitator co-signs and pays the network fee, so the buyer never needs a gas balance — it only pays the 0.01 CCD price |
| **Agent Registry MCP server** — `https://agent-registry-mcp.concordium.com/mcp` | Buyer verification uses the registry's own MCP/indexer data (`badge-check`, indexer agents endpoint) |
| **Concordium ID (testnet IP)** | Identities are issued by the testnet identity provider **without an ID document** — no human verification anywhere in this project |

Deliberately **not** used: the "Verified by Concordium" badge (needs human ID
verification) and Protocol-Level Tokens (no public PLT faucet on testnet — PLT
needs manual issuance via a form, so the demo pays in native test CCD).

## Architecture

```
buyer (CLI) ── verify ──► Agent Registry indexer + badge-check (MCP service)
     │                        ▲ card SHA-256 recomputed independently
     │ pay 0.01 test CCD
     ▼
seller (Express + x402 middleware) ── 402 ──► facilitator (in-process)
     │  facts: block-height (live node) · ccd-price (CoinGecko) · agent-count (live registry)
     ▼ settlement tx (sponsored V1, ~10s finality) ──► CCDExplorer link
     ▼ signed receipt ──► receipts/receipts.jsonl (append-only audit log)
```

Three distinct funded testnet accounts are required — **seller, buyer,
facilitator** — because the x402 facilitator rules forbid the sponsor being
the sender or the recipient. Keys come from environment variables; nothing
is stored in the repo. See [SETUP.md](SETUP.md).

## Quickstart

```bash
git clone https://github.com/edanteuu/verifact.git
cd verifact
npm install
cp .env.example .env   # fill in the three testnet accounts (see SETUP.md)
npm run check-setup    # node reachable? balances funded? registry reachable?
npm run smoke-test     # offline + read-only checks (no keys needed)
npm run test:local     # full local e2e: 402 shape, card serving, buyer refusals (no funded accounts needed)
npm run register-agent # phase 1: build public/agent-card.json → push to repo
                       # phase 2: register on-chain, anchor card via setAgentURI
npm run seller         # terminal 1 — serves http://localhost:3001
npm run buyer block-height   # terminal 2 — verify → pay → print the fact
npm run demo           # full end-to-end run, prints the evidence bundle
```

## Files

| Path | What it is |
|---|---|
| `src/config.ts` | All verified constants (contracts, CAIP-2, node, indexer, MCP, price) |
| `src/card.ts` | Agent Card builder (A2A + badge extension), SHA-256, `register`/`setAgentURI` param encoders, CIS-2 token-address derivation |
| `src/chain.ts` | gRPC client with automatic native→gRPC-web fallback, balances, nonce, block height, contract calls |
| `src/registry.ts` | Indexer + badge-check clients (with fetch retries), `verifySellerCard` (4 checks) |
| `src/facts.ts` | The three live facts (node, CoinGecko, registry) |
| `src/facilitator.ts` | `LocalFacilitatorClient` — in-process x402 facilitator wrapping the Concordium scheme |
| `src/seller.ts` | Express + x402 middleware: `/`, `/.well-known/agent-card.json`, `/facts`, `/facts/:name`, `/receipts`, `/health` |
| `src/buyer.ts` | 4-step verify-then-pay CLI |
| `src/receipts.ts` | Append-only JSONL audit log |
| `src/env.ts` | Minimal `.env` loader |
| `scripts/register-agent.ts` | Two-phase registration (card → on-chain → anchor) |
| `scripts/verify-seller.ts` | Read-only 4-check verdict on any seller |
| `scripts/check-setup.ts` | Pre-flight checks (env, node, balances, registry, card) |
| `scripts/demo.ts` | Full end-to-end run with evidence bundle |
| `scripts/smoke-test.ts` | Offline + read-only tests (no keys) |
| `scripts/local-test.ts` | Local end-to-end test with dummy accounts: 402 shape, byte-exact card serving, both buyer refusal paths, live facts |
| `docs/RESEARCH.md` | Verified-facts log — every address/endpoint checked live, 28 Nov 2026 |
| `SETUP.md` | One-time testnet wallet setup (3 accounts, faucet, key export) |
| `public/agent-card.json` | The seller's Agent Card, generated by `register-agent` phase 1 and pushed here so the on-chain hash matches the public file (see SETUP.md step 7) |
| `docs/PATH_TO_PRODUCTION.md` | Mainnet path: PLT, standalone facilitator, real pricing |
| `docs/DEMO_SCRIPT.md` | The 60-second (and 3-minute) demo flow for the video |

## Verification status (2 Dec 2026)

- `npx tsc --noEmit` — **clean** (zero errors).
- `npm run smoke-test` — **12/12 pass**, including the CIS-2 token-address
  derivation checked against two independently known addresses
  (testnet `<12802,0>` token 0 → `JyP9TtQC3HCNrTYR3sc2T`;
  mainnet `<10082,0>` token 40 → `Mf22pFZuWLFzMWDPP4qzj`) and a live
  indexer read (1,312 Active testnet agents on 2 Dec).
- `npm run test:local` — **pass** on everything that does not need funded
  accounts: seller boots; unpaid `GET /facts/block-height` returns **402**
  with exactly `scheme: exact`, `network: ccd:4221332d34e1694168c2a0c0b3fd0f27`,
  `amount: "10000"`, `asset: "CCD"`, `payTo: <seller>`,
  `extra.feePayer: <facilitator>`; the Agent Card is served byte-exact
  (SHA-256 matches); the buyer **refuses** an unregistered seller
  ("no Active CIS-8004 agent found") and **refuses** when the card URL
  does not serve the card — both before any payment. Live facts verified:
  CCD price from CoinGecko and the registry agent count from the indexer.
  The block-height fact reads the testnet node over gRPC (native transport
  with automatic gRPC-web fallback); node reachability was verified from
  the demo machine (`check-setup`: last finalized block 51,398,725 on
  28 Nov).

**Not yet verified end-to-end** (needs funded testnet accounts): the actual `register` transaction, an actual x402 settlement, a
`badge_valid: true` for our own agent, and the full `npm run demo` flow.
See "What remains" below.

## What remains

1. One-time wallet setup (user, ~15 min) — [SETUP.md](SETUP.md): install
   Concordium Wallet for Web, create a testnet identity (no ID document),
   create 3 accounts, fund each from the faucet, export the 3 private keys
   into `.env` (never commit `.env`).
2. Run `npm run register-agent` (two phases; the card must be pushed to the
   public repo between phases).
3. Run `npm run demo` once with real keys; capture the CCDExplorer
   settlement links for the submission.
4. Record the demo video (≤ 3 min) — script in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).
5. Write the submission (description + repo + video + CCDExplorer link +
   path-to-production doc) from the project page.

## License

MIT — see [LICENSE](LICENSE).
