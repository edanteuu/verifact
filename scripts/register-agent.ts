/**
 * VeriFact — registration script (two phases, because the Agent Card must
 * be hosted byte-exact BEFORE it can be anchored on-chain, and the card's
 * badge block needs the token address that only exists AFTER registration).
 *
 * Phase 1 (no keys, no chain):
 *   npm run register-agent -- --phase1
 *   -> builds public/agent-card.json (placeholder token address),
 *      prints its SHA-256. Push the file to the public repo, then run phase 2.
 *
 * Phase 2 (needs SELLER key + funded testnet account):
 *   npm run register-agent -- --phase2
 *   -> dry-run invoke of CIS-8004 `register` on testnet contract <12802,0>
 *      -> sends the register tx (agent_uri + metadata_hash)
 *      -> waits for finalization, finds the new token_id via the indexer
 *      -> computes the token address, rebuilds the card with it, writes it
 *      -> sends `setAgentURI` to anchor the final card hash on-chain
 *      -> prints the CCDExplorer link. Then push the updated card file and
 *         run npm run verify-seller.
 */
import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  buildAgentCard,
  computeTokenAddress,
  encodeRegisterParam,
  encodeSetAgentUriParam,
  sha256Hex,
} from '../src/card.js';
import {
  getBalanceMicroCcd,
  getReceiveName,
  resolveGrpcClient,
  roleKeys,
  sendUpdateContract,
} from '../src/chain.js';
import { CIS8004_CONTRACT, EXPLORER_TX } from '../src/config.js';
import { loadEnv, requiredEnv } from '../src/env.js';
import { listAgentsByOwner } from '../src/registry.js';

loadEnv();

const CARD_PATH = path.join(process.cwd(), 'public', 'agent-card.json');

function cardInput(sellerAddress: string, cardUrl: string, serviceUrl: string, tokenAddress?: string) {
  return {
    name: 'VeriFact',
    description:
      'Pay-per-fact oracle agent on Concordium testnet. Sells one verified on-chain fact per x402 payment (0.01 test CCD), with the network fee sponsored by its facilitator. Buyers verify this card against the CIS-8004 registry before paying.',
    ownerAccount: sellerAddress,
    agentWallet: sellerAddress,
    cardUrl,
    serviceUrl,
    skills: [
      {
        id: 'block-height',
        name: 'Latest finalized block height',
        description: 'Returns the latest finalized block height on Concordium testnet, live from the node.',
        tags: ['concordium', 'chain-data', 'block'],
      },
      {
        id: 'ccd-price',
        name: 'CCD price in USD',
        description: 'Returns the live CCD/USD price from CoinGecko.',
        tags: ['price', 'ccd', 'market-data'],
      },
      {
        id: 'agent-count',
        name: 'Registered agent count',
        description: 'Returns the live count of Active agents in the CIS-8004 testnet registry.',
        tags: ['concordium', 'registry', 'agents'],
      },
    ],
    tokenAddress,
  };
}

async function phase1(): Promise<void> {
  const sellerKeys = roleKeys('SELLER');
  const cardUrl = requiredEnv('AGENT_CARD_URL');
  const serviceUrl = process.env.SELLER_BASE_URL ?? 'http://localhost:3001';
  const card = buildAgentCard(cardInput(sellerKeys.address, cardUrl, serviceUrl));
  writeFileSync(CARD_PATH, card, 'utf8');
  console.log(`[register] phase 1 — card written to ${CARD_PATH}`);
  console.log(`[register] SHA-256: ${sha256Hex(card)}`);
  console.log('[register] NEXT: push public/agent-card.json to the public repo');
  console.log(`[register] (it must be served byte-exact at ${cardUrl})`);
  console.log('[register] THEN: npm run register-agent -- --phase2');
}

async function waitForNewAgent(
  owner: string,
  previousMaxTokenId: number,
): Promise<{ token_id: number }> {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const agents = await listAgentsByOwner(owner, 'testnet');
    const fresh = agents
      .filter((a) => a.status === 'Active' && a.token_id > previousMaxTokenId)
      .sort((a, b) => b.token_id - a.token_id);
    if (fresh.length > 0) return { token_id: fresh[0].token_id };
    await new Promise((r) => setTimeout(r, 10_000));
  }
  throw new Error('timed out waiting for the new agent to appear in the indexer (3 min)');
}

async function phase2(): Promise<void> {
  const sellerKeys = roleKeys('SELLER');
  const cardUrl = requiredEnv('AGENT_CARD_URL');
  const serviceUrl = process.env.SELLER_BASE_URL ?? 'http://localhost:3001';

  const existingCard = readFileSync(CARD_PATH, 'utf8');
  const cardHash = sha256Hex(existingCard);
  console.log(`[register] phase 2 — card SHA-256: ${cardHash}`);

  const client = await resolveGrpcClient();
  if (!client) {
    throw new Error(
      'testnet node unreachable on both gRPC transports (native + gRPC-web) — check network/firewall for grpc.testnet.concordium.com:20000',
    );
  }
  const balance = await getBalanceMicroCcd(client, sellerKeys.address);
  console.log(`[register] seller balance: ${(Number(balance) / 1e6).toFixed(2)} test CCD`);
  if (balance < 1_000_000n) {
    throw new Error('seller balance too low — fund the account from the testnet faucet first (see SETUP.md)');
  }

  const before = await listAgentsByOwner(sellerKeys.address, 'testnet');
  const previousMax = before.reduce((m, a) => Math.max(m, a.token_id), -1);

  const receiveName = await getReceiveName(
    client,
    CIS8004_CONTRACT.index,
    CIS8004_CONTRACT.subindex,
    'register',
  );
  console.log(`[register] register entrypoint: ${receiveName}`);
  const param = encodeRegisterParam(cardUrl, cardHash);
  const { txHash } = await sendUpdateContract(client, sellerKeys, {
    contractIndex: CIS8004_CONTRACT.index,
    contractSubindex: CIS8004_CONTRACT.subindex,
    receiveName,
    parameter: param,
  });
  console.log(`[register] register tx finalized: ${txHash}`);
  console.log(`[register] explorer: ${EXPLORER_TX(txHash)}`);

  const { token_id } = await waitForNewAgent(sellerKeys.address, previousMax);
  console.log(`[register] new agent token_id: ${token_id}`);
  const tokenAddress = computeTokenAddress(
    CIS8004_CONTRACT.index,
    CIS8004_CONTRACT.subindex,
    BigInt(token_id),
  );
  console.log(`[register] token address (badge): ${tokenAddress}`);

  // Rebuild the card with the real token address and re-anchor its hash.
  const finalCard = buildAgentCard(
    cardInput(sellerKeys.address, cardUrl, serviceUrl, tokenAddress),
  );
  writeFileSync(CARD_PATH, finalCard, 'utf8');
  const finalHash = sha256Hex(finalCard);
  console.log(`[register] final card SHA-256: ${finalHash}`);

  const setUriName = await getReceiveName(
    client,
    CIS8004_CONTRACT.index,
    CIS8004_CONTRACT.subindex,
    'setAgentURI',
  );
  const { txHash: tx2 } = await sendUpdateContract(client, sellerKeys, {
    contractIndex: CIS8004_CONTRACT.index,
    contractSubindex: CIS8004_CONTRACT.subindex,
    receiveName: setUriName,
    parameter: encodeSetAgentUriParam(BigInt(token_id), cardUrl, finalHash),
  });
  console.log(`[register] setAgentURI tx finalized: ${tx2}`);
  console.log(`[register] explorer: ${EXPLORER_TX(tx2)}`);
  console.log('[register] NEXT: push the updated public/agent-card.json to the repo');
  console.log('[register] THEN: npm run verify-seller');
  console.log(`[register] token address for the submission: ${tokenAddress}`);
}

const phase = process.argv.includes('--phase2') ? 2 : 1;
if (phase === 1) {
  await phase1();
} else {
  await phase2().catch((err) => {
    console.error('[register] fatal:', (err as Error).message);
    process.exit(1);
  });
}
