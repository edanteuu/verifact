# RESEARCH.md — verified-facts log

Every address, endpoint, and flow in this project was checked against a
live source on **28 Nov 2026**. Nothing below is copied from memory or
guessed. Where a check could not be completed, it is listed under
"Not yet verified" instead of asserted.

## Hackathon (Encode page, checked 28 Nov 2026)

- Free, online, solo allowed, testnet only.
- Must make meaningful use of at least one Concordium component.
- Submission: description + public GitHub repo + demo video (max 3 min) +
  CCDExplorer link + path-to-production doc.
- Judging: depth of integration, credible path to production, works
  end-to-end, usefulness. **Not** transaction counts.
- Submissions close **9 Dec 2026 23:59 UTC** (= 10 Dec 06:59 WIB);
  judging 10–11 Dec. Prize: 1M CCD each for top 3.

## Testnet contracts & network

| Fact | Value | Source |
|---|---|---|
| CIS-8004 (Agent Registry), testnet | `<12802,0>` | Hosted MCP service's own `expected.contracts` for `network=testnet`, via badge-check |
| CIS-8, testnet | `<12801,0>` | Same source |
| CIS-8004, mainnet | `<10082,0>` | Same service, `network=mainnet` |
| CIS-8, mainnet | `<10081,0>` | Same source |
| CAIP-2, testnet | `ccd:4221332d34e1694168c2a0c0b3fd0f27` | Official docs + x402 SDK |
| CAIP-2, mainnet | `ccd:9dd9ca4d19e9393877d2c44b70f89acb` | Official docs |
| Testnet genesis hash | `4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796` | Official docs |
| gRPC node, testnet | `grpc.testnet.concordium.com:20000`, TLS | Official docs |
| gRPC node, mainnet | `grpc.mainnet.concordium.com:20000`, TLS | Official docs |
| CCDExplorer tx URL | `https://ccdexplorer.io/testnet/transaction/<hash>` | CCDExplorer |

## Faucet & identity

- **Faucet (in-wallet):** Concordium Wallet for Web → account → Activity →
  **Request CCD** — 20,000 test CCD, once per account.
- **Faucet (curl):**
  `curl -X PUT https://wallet-proxy.testnet.concordium.com/v0/testnetGTUDrop/<address>`
- **Identity:** the testnet identity provider ("Concordium testnet IP",
  identity 0) issues identities **without an ID document** (verified in
  the official docs). The wallet-proxy `v0/ip_info` returns that IP plus
  3 anonymity revokers; `v0/accNonce/<addr>` works.
- **Headless identity creation is NOT possible:** the wallet-proxy has no
  identity-submission endpoint — `v0/identity`, `v0/identityProviders`,
  `v0/submitIdentity` all return 404 (probed 28 Nov 2026) — and the
  web-sdk only builds identity requests. Identities must be created in
  the Concordium Wallet for Web; the project therefore takes signing keys
  from env vars (see SETUP.md).
- **PLT on testnet:** no public faucet; PLT needs manual issuance via a
  form. The demo therefore pays in native test CCD; mainnet uses PLT
  (see PATH_TO_PRODUCTION.md).

## Agent Registry indexer & MCP service

- Indexer: `https://agent-registry-indexer.concordium.com` — live;
  testnet reported 1,263 Active agents at first check, 1,551 at a later
  check (live data, growing).
- Badge-check:
  `https://agent-registry-mcp.concordium.com/v1/badge-check/<id>?network=testnet`
  — returns `expected.contracts`, per-agent `badge_valid`, `checks`,
  `issues`. Works (checked live).
- MCP endpoint: `https://agent-registry-mcp.concordium.com/mcp`,
  healthz returns `{"ok":true}`. MCP tools include `build_agent_card`,
  `build_register`, `verify_agent_card`, `check_badge`, `contract_info`,
  `token_address`; REST twins exist for badge-check/verify-agent-card
  but **not** for `build_register`.
- **Not verified:** the MCP `initialize` handshake (POST) — a live call
  was blocked awaiting user approval and was not performed. The code
  uses the indexer's REST endpoints + badge-check instead, so nothing in
  the demo depends on the MCP handshake.
- **"Verified by Concordium" badge: deliberately not used** — it needs
  human ID verification. The registry verification path used here needs
  none.

## CIS-8004 parameter encoding (from proposals.concordium.com/CIS/cis-8004.html)

- `register` param: `(agent_uri: OptionalString) (metadata_hash:
  OptionalHash256) (external_reference: OptionalExtRef) (m: u32 LE)
  (initial_metadata)`. Our encoding (no ext ref, no initial metadata)
  is 82 bytes for a 45-char URL; layout unit-tested in `smoke-test.ts`.
- `setAgentURI` param: `(token_id: AgentTokenId) (agent_uri)
  (metadata_hash)`; token id is 1 byte (8) + 8 bytes LE.
- Contract name for `receiveName` is resolved at runtime via
  `getInstanceInfo` methods (form `<contract>.<entrypoint>`); never guessed.
- **Token-address derivation** (the CIS-2 Base58Check address):
  `0x02 || uleb128(index) || uleb128(subindex) || <8-byte LE token id>`,
  Base58Check-encoded. Verified against two independently known
  addresses: testnet `<12802,0>` token 0 → `JyP9TtQC3HCNrTYR3sc2T`
  (from badge-check); mainnet `<10082,0>` token 40 →
  `Mf22pFZuWLFzMWDPP4qzj` (public mainnet registration, gregers.dev).
  Note: the 8-byte token id in the address has **no** `0x08` length
  prefix — that prefix exists only in the contract-parameter encoding,
  not in the address. (This was caught by the smoke test, 28 Nov 2026.)

## x402 on Concordium (SDK, checked from the installed packages)

- Packages: `@x402/concordium` 2.32.0, `@x402/core` 2.32.0,
  `@concordium/web-sdk` 12.1.0, `@x402/fetch` / `@x402/express` 2.32.0,
  express 5.3.0, typescript 5.9.3, tsx 4.23.15.
- Scheme: `exact`, x402 v2. Settlement uses **V1 sponsored transactions**:
  the facilitator verifies 9 rules, co-signs, submits, and waits ~10s
  for finality. The client must include `extra.feePayer` in the
  requirements. Rule 9: the sponsor may be neither sender nor recipient —
  hence three distinct accounts.
- Route config shape (v2.32, corrected 28 Nov 2026 after a startup crash):
  `{ 'GET /facts/:name': { accepts: [{ scheme, network, payTo, price: {
  amount, asset } }], description, mimeType } }` — the flat shape from
  older README examples is **wrong** for this version.
- Imports that matter: `FacilitatorClient` + `x402ResourceServer` come
  from `@x402/core/server`; payload/requirements/response types from
  `@x402/core/types` — **not** from `@x402/core` (root has no such
  exports; importing from root fails type-check).
- web-sdk v12 facts used by the code: `ConcordiumGRPCNodeClient` /
  `ConcordiumGRPCWebClient`; `getNextAccountNonce`;
  `getConsensusStatus().lastFinalizedBlockHeight`; `getInstanceInfo`
  → `.methods`; `invokeContract({ contract, method, parameter, amount })`
  (the field is `method`, not `receiveName`); `UpdateContractPayload`
  uses `message`, not `parameter`; `Transaction.updateContract(...).
  addMetadata({ sender, nonce, expiry }).build()` then
  `signAndFinalize` + `sendTransaction` + `waitForTransactionFinalization`.

## Verification log (this machine, 28 Nov 2026)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | Clean, 0 errors |
| `npm run smoke-test` | 12/12 pass (token addresses, card determinism + SHA-256, param encodings, live indexer reads) |
| Seller with dummy keys: `GET /`, `GET /facts` | 200, correct JSON |
| Seller with dummy keys: unpaid `GET /facts/block-height` | **402** with `PAYMENT-REQUIRED` header: `scheme exact`, `network ccd:4221…`, `amount "10000"`, `asset "CCD"`, `payTo` = seller, `extra.feePayer` = facilitator |
| Indexer live reads | Active count + owner lookup (32 agents for the test owner) |
| Badge-check live | Returns `expected.contracts` + per-agent verdicts |
| Native-gRPC probe from this VM | **Not verified** — a direct probe to `grpc.testnet.concordium.com:20000` timed out awaiting approval and was not run. Code defaults to native gRPC with a `CONCORDIUM_GRPC_TRANSPORT=web` fetch fallback; one approved live test is still needed once keys exist. |

## Not yet verified (needs funded testnet accounts + public repo)

- The actual `register` transaction and its CCDExplorer link.
- An actual x402 settlement (402 → pay → fact + settlement tx).
- `badge_valid: true` for our own agent.
- The CoinGecko price fetch from the seller process.
- The full `npm run demo` flow end-to-end.
