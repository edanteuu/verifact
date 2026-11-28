# Path to production

VeriFact is built on testnet with the exact same code paths that run on
mainnet. Nothing in the architecture is testnet-only except the network,
the currency, and the identity provider. This document is the credible,
step-by-step path from the hackathon demo to a production service.

## What changes for mainnet (and what doesn't)

| Piece | Testnet (demo) | Mainnet (production) |
|---|---|---|
| Network / CAIP-2 | `ccd:4221332d34e1694168c2a0c0b3fd0f27` | `ccd:9dd9ca4d19e9393877d2c44b70f89acb` |
| Node | `grpc.testnet.concordium.com:20000` | `grpc.mainnet.concordium.com:20000` |
| Agent Registry | CIS-8004 `<12802,0>` | CIS-8004 `<10082,0>` (CIS-8 `<10081,0>`) |
| Payment asset | Native test CCD (free faucet) | **PLT stablecoin** (e.g. a USD-pegged PLT) — a fixed 0.01 CCD price becomes a fixed $0.01 price, so fact prices stop floating with CCD |
| Identity | Testnet IP, no ID document | A real identity provider (passport/ID) for the operator accounts; buyer agents need no identity at all — they only need a funded account |
| Facilitator | In-process, inside the seller | **Standalone service** with its own CCD float, rate limits, and allow-list (see below) |
| Agent Card hosting | `raw.githubusercontent.com` | Same (any public URL), plus the card hash stays anchored on-chain |
| Code | — | No code change: network, contract, and asset are all config (`src/config.ts`, `.env`) |

## 1. Stablecoin pricing (PLT)

The demo charges 0.01 test CCD per fact because testnet has no public PLT
faucet (PLT needs manual issuance via a form). On mainnet the price becomes
a fixed PLT amount — e.g. 0.01 USD-pegged PLT per fact. The x402 `exact`
scheme already supports any asset: only the `price.asset` in the route
config changes (from `CCD` to the PLT token identifier) and the facilitator
scheme is already asset-aware. The buyer's budget logic is unchanged — it
still verifies the seller first, then pays exactly the quoted amount.

## 2. Standalone facilitator with a CCD float

In the demo the facilitator runs in-process inside the seller, which is
fine for a demo but wrong for production: the fee-sponsoring key would live
next to the selling key, and there is no rate limiting. Production splits
it out:

- The facilitator becomes its own service (same `LocalFacilitatorClient`
  code, new process), holding a CCD float sized to expected volume
  (e.g. 1,000 CCD — at the sponsored-settlement fee seen on testnet,
  on the order of 0.001 CCD per settlement, that covers on the order of
  ~1M settlements; the figure must be re-measured on mainnet before
  sizing the float).
- It allow-lists the seller accounts it sponsors for, caps sponsorship per
  buyer per hour, and refuses to sponsor transactions where it is the
  sender or recipient (the x402 rule the demo already enforces by using
  three distinct accounts).
- The float is refilled from fact revenue: a fixed share of each sale
  (e.g. 10%) is swept to the facilitator account. Sponsorship is therefore
  self-funding as long as fee-per-fact < price-per-fact, which holds by
  orders of magnitude at 0.01 per fact.
- If the float runs dry, the facilitator fails closed: the seller returns
  402s with the feePayer removed and buyers pay their own fees — the
  service degrades, it never silently charges the buyer extra.

## 3. Trust: registry verification stays the core

The buyer-side verification does not change on mainnet — it is the whole
point of the product:

1. Fetch the seller's Agent Card from its public URL.
2. Recompute SHA-256 independently; compare with the on-chain
   `metadata_hash` in the CIS-8004 registration (`<10082,0>` on mainnet).
3. Check the registration is `Active` and the badge-check passes via the
   registry MCP service.
4. Only then pay — and only the exact quoted amount, to the exact `payTo`.

A seller that tampers with its card, lets its registration lapse, or
impersonates another agent is refused payment automatically. On mainnet
this is what lets a buyer agent pay a stranger agent for data: the
registry is the trust anchor, not the seller's word. The optional
"Verified by Concordium" badge (human ID verification) can be added later
for sellers that want it, but the design deliberately does not require it.

## 4. Audit trail → accountability (EU AI Act Art. 12)

Every sale already produces two records that survive the transaction:

- **On-chain:** the settlement transaction (CCDExplorer link) — who paid
  whom, how much, when, in which block.
- **Off-chain:** the signed receipt in `receipts.jsonl` — which fact, which
  value, which card hash was verified, and the settlement hash.

For production, the JSONL log moves to append-only object storage with a
daily hash anchored on-chain (a single cheap transaction per day covers
thousands of receipts), and receipts get a retention policy (e.g. 7 years,
to be confirmed against the applicable record-keeping duties for
automated decision systems). No personal data is logged — only account
addresses, fact names, values, and hashes.

## 5. Scaling the fact catalogue

The three demo facts are deliberately the cheapest credible ones (a node
read, a public API, a registry read). The same route pattern scales to
paid data a buyer agent actually wants: exchange-rate snapshots, weather
for a place, a web page's current headline, a model's inference result.
Each new fact is one entry in `src/facts.ts` + one line in the seller's
route table; pricing stays per-fact, so the seller can price facts by cost
(expensive facts cost more, cheap facts stay at 0.01). The registry card
advertises the catalogue, so buyers discover new facts from the card
itself.

## 6. What we will not do

- No custodial balances: buyers pay per fact from their own account; the
  seller never holds buyer funds.
- No off-chain reputation database: trust comes from the on-chain registry,
  not from a score we operate.
- No transaction-count gaming: the judging criteria for this hackathon say
  it explicitly, and the business model says it too — revenue is per fact
  sold, not per transaction mined.

## Estimated effort

| Step | Effort |
|---|---|
| Mainnet config + PLT pricing | < 1 day (config-only) |
| Standalone facilitator + float + rate limits | 2–3 days |
| Receipt anchoring + retention | 1–2 days |
| Real identity provider for operator accounts | 1 day (wallet flow, already supported) |
| Fact catalogue expansion (5–10 paid facts) | 1 week |
| Total to a chargeable mainnet service | ~2 weeks, one engineer |
