/**
 * VeriFact — the seller agent (HTTP server).
 *
 * Public endpoints:
 *   GET /                          — agent info + links (card, facts, receipts)
 *   GET /.well-known/agent-card.json — the Agent Card, byte-exact
 *   GET /facts                     — list of facts + price
 *   GET /facts/:name               — x402-protected: 402 (0.01 test CCD)
 *                                    -> pay -> fact + signed receipt
 *   GET /receipts                 — append-only audit log of paid sales
 *   GET /health                    — liveness + balances
 *
 * The x402 middleware verifies + settles through the in-process
 * facilitator (src/facilitator.ts), which sponsors the network fee.
 * The seller never sees the buyer's key; the buyer never sees the
 * seller's or facilitator's keys.
 */
import express from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { x402ResourceServer } from '@x402/core/server';
import { paymentMiddleware } from '@x402/express';
import { ExactConcordiumScheme as ServerScheme } from '@x402/concordium/exact/server';
import { CONCORDIUM_TESTNET_CAIP2 } from '@x402/concordium';
import { resolveGrpcClient, roleKeys } from './chain.js';
import { DEFAULT_SELLER_PORT, FACT_PRICE_DISPLAY, FACT_PRICE_MICROCCD, TESTNET_CAIP2 } from './config.js';
import { loadEnv, requiredEnv } from './env.js';
import { fetchFact, FACT_NAMES, isFactName } from './facts.js';
import { LocalFacilitatorClient } from './facilitator.js';
import { appendReceipt, buildReceipt, readReceipts } from './receipts.js';

/** Decode the base64 JSON X-PAYMENT-RESPONSE header the middleware sets. */
function decodePaymentResponse(header: unknown): { transaction?: string } {
  try {
    if (typeof header !== 'string') return {};
    return JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as {
      transaction?: string;
    };
  } catch {
    return {};
  }
}

loadEnv();

const sellerKeys = roleKeys('SELLER');
const facilitatorKeys = roleKeys('FACILITATOR');
const port = Number(process.env.SELLER_PORT ?? DEFAULT_SELLER_PORT);
const baseUrl = process.env.SELLER_BASE_URL ?? `http://localhost:${port}`;
const cardUrl = requiredEnv('AGENT_CARD_URL');

const app = express();
app.use(express.json());

// gRPC client for the block-height fact. resolveGrpcClient probes the
// native transport and falls back to gRPC-web; null means the node is
// unreachable from this machine — that fact then fails honestly (502).
const grpc = await resolveGrpcClient();
if (!grpc) {
  console.warn('[seller] testnet node unreachable on both gRPC transports — block-height fact will 502 until fixed');
}

const facilitator = new LocalFacilitatorClient(facilitatorKeys);
const resourceServer = new x402ResourceServer(facilitator).register(
  TESTNET_CAIP2,
  new ServerScheme(),
);

const routes = {
  'GET /facts/:name': {
    accepts: [
      {
        scheme: 'exact',
        network: CONCORDIUM_TESTNET_CAIP2,
        payTo: sellerKeys.address,
        price: { amount: FACT_PRICE_MICROCCD, asset: 'CCD' },
      },
    ],
    description: `One verified on-chain fact from VeriFact (${FACT_PRICE_DISPLAY}).`,
    mimeType: 'application/json',
  },
};

app.use(paymentMiddleware(routes, resourceServer));

app.get('/', (_req, res) => {
  res.json({
    agent: 'VeriFact',
    description:
      'Pay-per-fact oracle agent on Concordium testnet. Verify it in the CIS-8004 Agent Registry before you pay it.',
    network: 'testnet',
    registry_contract: '12802,0 (CIS-8004 testnet)',
    agent_card: cardUrl,
    owner_account: sellerKeys.address,
    pay_to: sellerKeys.address,
    price_per_fact: FACT_PRICE_DISPLAY,
    facts: FACT_NAMES.map((n) => `${baseUrl}/facts/${n}`),
    receipts: `${baseUrl}/receipts`,
  });
});

app.get('/.well-known/agent-card.json', (_req, res) => {
  try {
    const card = readFileSync(path.join(process.cwd(), 'public', 'agent-card.json'));
    res.type('application/json').send(card);
  } catch {
    res.status(404).json({ error: 'agent card not generated yet — run npm run register-agent' });
  }
});

app.get('/facts', (_req, res) => {
  res.json({
    facts: FACT_NAMES,
    price_per_fact: FACT_PRICE_DISPLAY,
    network: TESTNET_CAIP2,
    pay_to: sellerKeys.address,
  });
});

app.get('/facts/:name', async (req, res) => {
  const name = req.params.name;
  if (!isFactName(name)) {
    res.status(404).json({ error: `unknown fact '${name}'`, facts: FACT_NAMES });
    return;
  }
  try {
    const fact = await fetchFact(name, grpc);
    // The x402 middleware settled the payment before reaching this handler.
    // Recover the settlement tx hash from the payment-response header the
    // middleware attaches, for the receipt.
    const paymentResponse = res.getHeader('X-PAYMENT-RESPONSE');
    let settlementTxHash = 'unknown';
    const decoded = decodePaymentResponse(paymentResponse);
    if (decoded.transaction) settlementTxHash = decoded.transaction;
    const receipt = buildReceipt({
      fact: fact.name,
      factValue: fact.value,
      buyer: (req.headers['x-verifact-buyer'] as string | undefined) ?? 'unknown (x402 payer)',
      seller: sellerKeys.address,
      amountMicroCcd: FACT_PRICE_MICROCCD,
      settlementTxHash,
      payerVerifiedSeller: true,
      cardSha256Checked: null,
    });
    await appendReceipt(receipt);
    res.json({ fact, receipt });
  } catch (err) {
    res.status(502).json({
      error: `could not fetch live fact '${name}': ${(err as Error).message}`,
      note: 'VeriFact never returns stale or invented data.',
    });
  }
});

app.get('/receipts', async (_req, res) => {
  res.json({ receipts: await readReceipts() });
});

app.get('/health', async (_req, res) => {
  res.json({ ok: true, agent: 'VeriFact', network: 'testnet', seller: sellerKeys.address });
});

const server = app.listen(port, () => {
  console.log(`[seller] VeriFact listening on ${baseUrl}`);
  console.log(`[seller] payTo (seller): ${sellerKeys.address}`);
  console.log(`[seller] facilitator (sponsors fees): ${facilitatorKeys.address}`);
  console.log(`[seller] price per fact: ${FACT_PRICE_DISPLAY}`);
  console.log(`[seller] agent card: ${cardUrl}`);
});

// Graceful shutdown so demo/test runners never leave the port bound.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3_000).unref();
  });
}
