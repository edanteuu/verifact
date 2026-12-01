/**
 * VeriFact — the buyer agent (CLI).
 *
 * Usage:
 *   npm run buyer -- <fact-name> [seller-base-url]
 *   npm run buyer -- block-height
 *   npm run buyer -- ccd-price http://localhost:3001
 *
 * The buyer NEVER pays a stranger. Before any payment it:
 *   1. fetches the seller's Agent Card from its public URL,
 *   2. finds the seller in the CIS-8004 testnet registry (indexer) and
 *      requires status Active under the expected owner account,
 *   3. re-fetches the card and recomputes SHA-256, requiring an exact
 *      match with the on-chain metadata_hash,
 *   4. cross-checks the hosted badge-check endpoint.
 * Any failure aborts BEFORE the 402 is ever answered — no payment is made.
 *
 * Only then does it call the paid endpoint: the first call returns 402,
 * the x402 client signs a 0.01 test CCD sponsored transaction (the
 * facilitator pays the fee), retries with the payment, and the seller
 * returns the fact + receipt.
 */
import { AccountAddress, buildBasicAccountSigner } from '@concordium/web-sdk';
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { ExactConcordiumScheme } from '@x402/concordium/exact/client';
import { CONCORDIUM_TESTNET_CAIP2 } from '@x402/concordium';
import { EXPLORER_TX, TESTNET_CAIP2 } from './config.js';
import { loadEnv, requiredEnv } from './env.js';
import { badgeCheck, fetchWithRetry, listAgentsByOwner, verifySellerCard } from './registry.js';
import { roleKeys } from './chain.js';
import { FACT_NAMES, isFactName, type FactName } from './facts.js';

loadEnv();

async function main(): Promise<void> {
  const factName = process.argv[2];
  const sellerBase = process.argv[3] ?? process.env.SELLER_BASE_URL ?? 'http://localhost:3001';
  if (!factName || !isFactName(factName)) {
    console.error(`Usage: npm run buyer -- <fact> [seller-base-url]`);
    console.error(`Facts: ${FACT_NAMES.join(', ')}`);
    process.exit(2);
  }
  const sellerKeys = roleKeys('SELLER');
  const buyerKeys = roleKeys('BUYER');
  const cardUrl = requiredEnv('AGENT_CARD_URL');

  console.log(`[buyer] fact wanted: ${factName}`);
  console.log(`[buyer] seller endpoint: ${sellerBase}/facts/${factName}`);
  console.log('[buyer] step 1/4 — fetch seller Agent Card...');
  let cardRes: Response;
  try {
    cardRes = await fetchWithRetry(cardUrl);
  } catch (err) {
    console.error(
      `[buyer] REFUSED: could not fetch agent card after retries (${(err as Error).message}). Not paying.`,
    );
    process.exit(1);
  }
  if (!cardRes.ok) {
    console.error(`[buyer] REFUSED: agent card URL returned HTTP ${cardRes.status}. Not paying.`);
    process.exit(1);
  }
  const cardBytes = Buffer.from(await cardRes.arrayBuffer());
  const card = JSON.parse(cardBytes.toString('utf8')) as { name?: string };
  console.log(`[buyer] card fetched: ${card.name ?? '(unnamed)'} (${cardBytes.length} bytes)`);

  console.log('[buyer] step 2/4 — registry lookup (indexer, testnet)...');
  const agents = await listAgentsByOwner(sellerKeys.address, 'testnet');
  const active = agents.filter((a) => a.status === 'Active');
  if (active.length === 0) {
    console.error(
      `[buyer] REFUSED: no Active CIS-8004 agent found for owner ${sellerKeys.address}. Not paying.`,
    );
    process.exit(1);
  }
  const agent = active[0];
  console.log(
    `[buyer] registry: token_id=${agent.token_id} status=Active agent_uri=${agent.agent_uri}`,
  );
  if (agent.agent_uri !== cardUrl) {
    console.error(
      `[buyer] REFUSED: on-chain agent_uri (${agent.agent_uri}) != expected card URL (${cardUrl}). Not paying.`,
    );
    process.exit(1);
  }

  console.log('[buyer] step 3/4 — recompute card SHA-256 vs on-chain metadata_hash...');
  const verified = await verifySellerCard(cardUrl, agent.metadata_hash_hex);
  console.log(`[buyer] ${verified.detail}`);
  if (!verified.match) {
    console.error('[buyer] REFUSED: card hash mismatch — card may have been tampered with. Not paying.');
    process.exit(1);
  }

  console.log('[buyer] step 4/4 — hosted badge-check cross-check...');
  const badge = await badgeCheck(sellerKeys.address, 'testnet');
  const badgeAgents = (badge as unknown as { agents?: { token_id: number; badge_valid: boolean }[] }).agents ?? [];
  const badgeEntry = badgeAgents.find((a) => a.token_id === agent.token_id);
  if (!badgeEntry || !badgeEntry.badge_valid) {
    console.error(
      `[buyer] REFUSED: hosted badge-check does not report token ${agent.token_id} as valid. Not paying.`,
    );
    process.exit(1);
  }
  console.log('[buyer] seller VERIFIED: Active in CIS-8004, card hash matches on-chain, badge valid. Proceeding to pay.');

  console.log('[buyer] paying 0.01 test CCD via x402 (fee sponsored by facilitator)...');
  const signer = {
    accountAddress: AccountAddress.fromBase58(buyerKeys.address),
    signer: buildBasicAccountSigner(buyerKeys.privateKey),
  };
  const client = new x402Client().register(
    CONCORDIUM_TESTNET_CAIP2,
    new ExactConcordiumScheme(signer),
  );
  const fetchWithPay = wrapFetchWithPayment(fetch, client);
  const res = await fetchWithPay(`${sellerBase}/facts/${factName}`, {
    headers: { 'x-verifact-buyer': buyerKeys.address },
  });
  if (!res.ok) {
    console.error(`[buyer] paid call failed: HTTP ${res.status} ${(await res.text()).slice(0, 500)}`);
    process.exit(1);
  }
  const body = (await res.json()) as {
    fact?: { name: string; value: string; unit: string; source: string; fetchedAt: string };
    receipt?: { settlementTxHash: string; receiptId: string };
  };
  console.log('[buyer] PAID. Fact received:');
  console.log(`  ${body.fact?.name}: ${body.fact?.value} ${body.fact?.unit ?? ''}`);
  console.log(`  source: ${body.fact?.source}`);
  console.log(`  fetched at: ${body.fact?.fetchedAt}`);
  if (body.receipt?.settlementTxHash && body.receipt.settlementTxHash !== 'unknown') {
    console.log(`  settlement tx: ${body.receipt.settlementTxHash}`);
    console.log(`  explorer: ${EXPLORER_TX(body.receipt.settlementTxHash)}`);
  } else {
    console.log('  settlement tx hash not reported by seller (see seller /receipts log).');
  }
  console.log(`[buyer] network: ${TESTNET_CAIP2}`);
}

main().catch((err) => {
  console.error('[buyer] fatal:', (err as Error).message);
  process.exit(1);
});
