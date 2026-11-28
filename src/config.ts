/**
 * VeriFact — shared constants.
 *
 * Every value below was verified against a live official source on
 * 28 Nov 2026 (see docs/RESEARCH.md). Nothing here is guessed:
 *  - testnet contract indices come from the hosted Agent Registry MCP
 *    service's own `expected.contracts` for network=testnet
 *    (GET /v1/badge-check/<account>?network=testnet).
 *  - CAIP-2 ids and gRPC endpoints come from the @x402/concordium README
 *    and docs.concordium.com.
 *  - the faucet + node endpoints come from docs.concordium.com.
 */
export const NETWORK = 'testnet' as const;

// CAIP-2 chain id for Concordium testnet (truncated genesis hash).
export const TESTNET_CAIP2 = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
export const MAINNET_CAIP2 = 'ccd:9dd9ca4d19e9393877d2c44b70f89acb';

// Full genesis hash (used in did:ccd / token-address forms).
export const TESTNET_GENESIS_HASH =
  '4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796';

// Public testnet gRPC v2 node (TLS, port 20000).
export const TESTNET_GRPC_HOST = 'grpc.testnet.concordium.com';
export const TESTNET_GRPC_PORT = 20000;

// CIS-8004 Agent Registry + CIS-8 External Key Registry on TESTNET.
// Mainnet is 10082,0 / 10081,0 — testnet deployed at different indices.
export const CIS8004_CONTRACT = { index: 12802n, subindex: 0n } as const;
export const CIS8_CONTRACT = { index: 12801n, subindex: 0n } as const;

// Hosted Agent Registry services (no auth, CORS open).
export const MCP_SERVICE_URL = 'https://agent-registry-mcp.concordium.com';
export const MCP_ENDPOINT = `${MCP_SERVICE_URL}/mcp`;
export const INDEXER_URL = 'https://agent-registry-indexer.concordium.com';
export const BADGE_CHECK_URL = `${MCP_SERVICE_URL}/v1/badge-check`;
export const VERIFY_CARD_URL = `${MCP_SERVICE_URL}/v1/verify-agent-card`;

// Faucet: in-wallet (Activity -> Request CCD, 20,000 test CCD, once per
// account) or direct:
//   curl -X PUT https://wallet-proxy.testnet.concordium.com/v0/testnetGTUDrop/<address>
export const FAUCET_URL =
  'https://wallet-proxy.testnet.concordium.com/v0/testnetGTUDrop';

// Block explorers.
export const EXPLORER_TX = (txHash: string) =>
  `https://ccdexplorer.io/testnet/transaction/${txHash}`;
export const EXPLORER_ACCOUNT = (address: string) =>
  `https://ccdexplorer.io/testnet/account/${address}`;
export const EXPLORER_CONTRACT = (index: bigint) =>
  `https://ccdexplorer.io/testnet/contract/${index}`;

// x402 pricing: 0.01 test CCD per fact = 10,000 microCCD (CCD has 6 decimals).
export const FACT_PRICE_MICROCCD = '10000';
export const FACT_PRICE_DISPLAY = '0.01 test CCD';

// The A2A badge extension URI stamped into every issued badge.
export const BADGE_EXTENSION_URI =
  'https://docs.concordium.com/a2a-extensions/concordium-badge/v1';

// Default local seller port (demo).
export const DEFAULT_SELLER_PORT = 3001;
