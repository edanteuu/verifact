# SETUP.md — one-time testnet wallet setup (~15 minutes)

VeriFact needs **three distinct funded testnet accounts**: a **seller**, a
**buyer**, and a **facilitator** (the account that sponsors network fees).
The x402 facilitator rules forbid the sponsor being the sender or the
recipient, so these three must be different accounts.

Everything here uses **test CCD only** (free, no real money) and the
**testnet identity provider, which issues identities without an ID document**
— no human verification anywhere in this project.

> Do this on your own PC, in your own browser. Never paste a private key
> into any chat, form, or website — only into the local `.env` file on your
> own machine. Never commit `.env` (it is git-ignored).

## Step 1 — Install Concordium Wallet for Web

On your PC, in Chrome (or a Chromium browser), install the **Concordium
Wallet for Web** extension from the Chrome Web Store, then create a new
wallet and write down the recovery phrase it shows you. Keep the phrase
offline — it is the only way to recover the wallet.

## Step 2 — Switch to testnet and create an identity (no ID needed)

1. In the wallet, switch the network to **testnet**.
2. Create an identity. The wallet will offer the **testnet identity
   provider ("Concordium testnet IP")** — select it. On testnet this
   identity is issued **without any ID document** (verified in the official
   docs, 28 Nov 2026); the flow completes in the wallet.
3. If the wallet asks you to choose an identity provider and only the
   testnet IP is listed, that is the right one (identity 0).

## Step 3 — Create three accounts

Create three separate accounts under that identity and name them so you can
tell them apart, e.g.:

- `verifact-seller`
- `verifact-buyer`
- `verifact-facilitator`

Copy each account's **address** (the long base58 string starting with `3`
or `4`, e.g. `3dt3UMPz…`) somewhere safe for now.

## Step 4 — Fund each account from the faucet (20,000 test CCD each)

For **each** of the three accounts, do one of:

- **In the wallet (easiest):** open the account → **Activity → Request CCD**.
  The faucet sends 20,000 test CCD, once per account.
- **Or with curl** (replace `<address>` with the account address):
  ```bash
  curl -X PUT https://wallet-proxy.testnet.concordium.com/v0/testnetGTUDrop/<address>
  ```

You need very little: each fact costs 0.01 test CCD, and the facilitator
pays the network fees out of its own balance. 20,000 test CCD is far more
than the whole demo needs. Verify a balance arrived before continuing
(the wallet shows it, or run `npm run check-setup` after step 5).

## Step 5 — Export the three private keys into `.env`

For **each** account, export its private key in the wallet (account details
→ export/backup option that reveals the private key — the exact label
depends on the wallet version; it exports a 64-character hex string).
Then:

```bash
cp .env.example .env
```

and fill in `.env`:

```env
SELLER_ADDRESS=<verifact-seller address>
SELLER_PRIVATE_KEY=<verifact-seller private key, 64 hex chars, no 0x prefix>
BUYER_ADDRESS=<verifact-buyer address>
BUYER_PRIVATE_KEY=<verifact-buyer private key>
FACILITATOR_ADDRESS=<verifact-facilitator address>
FACILITATOR_PRIVATE_KEY=<verifact-facilitator private key>
AGENT_CARD_URL=https://raw.githubusercontent.com/edanteuu/verifact/main/public/agent-card.json
SELLER_PORT=3001
SELLER_BASE_URL=http://localhost:3001
```

> `AGENT_CARD_URL` is the public URL where the Agent Card will live after
> `npm run register-agent` phase 1 + pushing `public/agent-card.json` to the
> public repo. If the repo name changes, update this URL to match — the card
> hash registered on-chain must match the file at this URL byte for byte.

## Step 6 — Verify the setup

```bash
git clone https://github.com/edanteuu/verifact.git
cd verifact
npm install
npm run check-setup
```

Expected: node reachable with a recent finalized block height, all three
balances well above zero, the registry indexer reachable, and (once the
card is published) the Agent Card fetchable at `AGENT_CARD_URL`.

If `check-setup` reports a zero balance, re-run the faucet for that
account (one request per account) and wait a few seconds for finality
(~10s on testnet).

## Step 7 — Register the agent (two phases)

```bash
npm run register-agent
```

- **Phase 1** builds `public/agent-card.json` and prints its SHA-256. Push
  that file to the public repo at the `AGENT_CARD_URL` above, then re-run
  the script.
- **Phase 2** sends the on-chain `register` transaction from the seller
  account, waits for finality, finds the new token id via the indexer,
  computes the token address, rebuilds the card with the real address, and
  anchors it with `setAgentURI`. You must push the rebuilt card to the repo
  again (same URL, updated bytes) — the on-chain hash must match the file.
- Verify with `npm run verify-seller` — it should report all four checks
  green, including `badge_valid: true` from the registry's badge-check.

## Step 8 — Run the demo

```bash
npm run seller            # terminal 1
npm run buyer block-height  # terminal 2
# or everything at once:
npm run demo
```

`npm run demo` prints the evidence bundle: the three facts, the settlement
transaction hashes, their CCDExplorer links, and the receipt log entries.

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `check-setup`: node unreachable | No network, the public node is down, or a firewall/proxy blocks `grpc.testnet.concordium.com:20000`. The code probes native gRPC first and falls back to the gRPC-web transport automatically; if both fail, check the network and retry. |
| Balance is 0 after faucet | Faucet is once per account and takes a few seconds; check the address matches the account; re-run `check-setup`. |
| `register-agent` phase 2 can't find the token | The indexer lags a few seconds behind finality; the script polls — wait for it to finish rather than re-running. |
| `verify-seller` reports card hash mismatch | The file at `AGENT_CARD_URL` is not the exact bytes that were hashed (e.g. the rebuilt card wasn't pushed, or GitHub served a cached copy). Re-push and re-check. |
| Buyer refuses to pay: "no Active CIS-8004 agent found" | The seller account has no Active registration yet — run step 7 first. This refusal is the security feature working as designed. |
| Buyer refuses to pay: "card hash mismatch" | The card at the URL doesn't match the on-chain hash. Fix the published file, don't bypass the check. |
