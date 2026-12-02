# DEMO_SCRIPT.md — the demo video

Target: **60 seconds** for the core flow (the submission allows up to
3 minutes; the extra time is used for the refusal cases and the audit
trail). All commands below are the real ones; the demo is recorded live
against testnet, not staged.

## 0:00–0:08 — The problem (voiceover + title card)

> "Agents need data from other agents, but they have no reason to trust
> them — and no way to pay them. VeriFact fixes both: every fact is
> verified in the Agent Registry before it is paid for, and paid for over
> x402 with the fee sponsored."

On screen: title card "VeriFact — pay-per-fact, verified before you pay".

## 0:08–0:25 — Buy a fact (the happy path)

Terminal 1 (already running): `npm run seller` — show the seller banner
with payTo, facilitator, price 0.01 test CCD.

Terminal 2:

```bash
npm run buyer block-height
```

On screen, the buyer prints its four verification steps live:

1. `step 1/4 — fetch seller Agent Card` from the public URL.
2. `step 2/4 — registry lookup` (indexer, testnet) — registration found.
3. `step 3/4 — recompute card SHA-256 vs on-chain metadata_hash` — match.
4. `step 4/4 — hosted badge-check cross-check` — `badge_valid: true`,
   then `seller VERIFIED … Proceeding to pay`.

Then it pays: `paying 0.01 test CCD via x402 (fee sponsored by
facilitator)` and prints the fact — `block-height = <live height>` — plus
the settlement tx hash, the CCDExplorer link, and the receipt id.

Cut to the CCDExplorer page for the settlement transaction (the link the
buyer printed) — visible on-chain proof the payment happened.

## 0:25–0:40 — The refusal cases (why verification matters)

```bash
npm run demo:refusals
```

One command runs the real buyer against three hostile setups and asserts
it refuses before paying, each time printing the `REFUSED: … Not paying.`
line on camera:

1. **Unregistered seller** — `REFUSED: no Active CIS-8004 agent found for
   owner <address>. Not paying.`
2. **Impersonated card URL** (a tampered card served from the wrong host)
   — `REFUSED: on-chain agent_uri (…) != expected card URL (…). Not paying.`
3. **Card URL gone (404)** — `REFUSED: agent card URL returned HTTP 404.
   Not paying.`

For the fourth case — the hosted card itself altered at the registered
URL, refused at the SHA-256 step (`REFUSED: card hash mismatch — card may
have been tampered with. Not paying.`) — coordinate the tamper push with
Muse during the recording session, then run:

```bash
npm run demo:refusals -- --hash-mismatch
```

Muse restores the real card afterwards; `npm run verify-seller` must be
green again before the happy-path segment is recorded (or record the
happy path first, then the tamper case last).

Voiceover: "An unregistered seller, an impersonated card, or a tampered
card gets no money. The check happens before any payment is constructed."

## 0:40–0:55 — The other two facts + audit trail

```bash
npm run buyer ccd-price
npm run buyer agent-count
```

Show the live CCD price and the live registered-agent count, then:

```bash
cat receipts/receipts.jsonl
```

Three receipts, each with fact, value, card hash, and settlement hash.
Voiceover: "Every sale leaves an on-chain transaction and a signed
receipt — an audit trail for every fact an agent ever bought."

## 0:55–1:00 — Close

Title card: "VeriFact — Agent Registry (CIS-8004) + x402 + sponsored
transactions. Testnet today, PLT stablecoin on mainnet." + repo URL.

## If using the full 3 minutes

- 1:00–1:45: walk through `npm run verify-seller` output (the four
  checks) and the Agent Card JSON, pointing at the badge extension and
  the on-chain hash.
- 1:45–2:30: show the registration itself on CCDExplorer (the `register`
  transaction to contract `<12802,0>`) and the token address.
- 2:30–3:00: the path to production in one slide (PLT pricing,
  standalone facilitator, receipt anchoring) + call to action.

## Recording checklist

- [ ] Seller running with real funded keys; buyer + facilitator funded.
- [ ] Agent registered on-chain, card pushed, `npm run verify-seller` green.
- [ ] Terminal font large enough to read at 1080p; hide the `.env` file
      (never show private keys on screen).
- [ ] CCDExplorer tabs pre-opened for the register tx and one settlement tx.
- [ ] Record in one take per section; the buyer output is deterministic
      in shape (values change, steps don't).
