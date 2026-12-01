/**
 * VeriFact — setup checker. Verifies every precondition for the live demo
 * and prints exactly what is missing, with the fix.
 *
 *   npm run check-setup
 *
 * Checks: .env keys present -> testnet node reachable -> each account
 * funded (>= 1 CCD) -> seller registered in CIS-8004 (if not, points at
 * the register script) -> card URL serves the exact registered bytes.
 */
import { getBalanceMicroCcd, getFinalizedBlockHeight, resolveGrpcClient, roleKeys } from '../src/chain.js';
import { loadEnv, requiredEnv } from '../src/env.js';
import { listAgentsByOwner, verifySellerCard } from '../src/registry.js';

loadEnv();

function fmtCcd(micro: bigint): string {
  return `${(Number(micro) / 1e6).toFixed(2)} CCD`;
}

async function main(): Promise<void> {
  let ok = true;
  const fail = (msg: string) => {
    ok = false;
    console.error(`  ✘ ${msg}`);
  };
  const pass = (msg: string) => console.log(`  ✔ ${msg}`);

  console.log('[setup] env keys...');
  let seller, buyer, facilitator;
  try {
    seller = roleKeys('SELLER');
    buyer = roleKeys('BUYER');
    facilitator = roleKeys('FACILITATOR');
    pass('SELLER / BUYER / FACILITATOR keys present');
  } catch (err) {
    fail((err as Error).message);
    process.exit(1);
  }
  const cardUrl = requiredEnv('AGENT_CARD_URL');
  if (
    seller.address === buyer.address ||
    seller.address === facilitator.address ||
    buyer.address === facilitator.address
  ) {
    fail('the three accounts must be DIFFERENT (x402 rule 9: sponsor != sender/recipient)');
  } else {
    pass('three accounts are distinct');
  }

  console.log('[setup] testnet node...');
  const client = await resolveGrpcClient();
  if (!client) {
    fail('testnet node unreachable on both gRPC transports (native + gRPC-web)');
    console.log('  hint: check network/firewall for grpc.testnet.concordium.com:20000, then retry');
    process.exit(1);
  }
  try {
    const height = await getFinalizedBlockHeight(client);
    pass(`node reachable, last finalized block ${height}`);
  } catch (err) {
    fail(`testnet node unreachable: ${(err as Error).message}`);
    process.exit(1);
  }

  console.log('[setup] balances (faucet = 20,000 test CCD per account)...');
  for (const [name, keys] of [
    ['seller', seller],
    ['buyer', buyer],
    ['facilitator', facilitator],
  ] as const) {
    try {
      const bal = await getBalanceMicroCcd(client, keys.address);
      if (bal < 1_000_000n) fail(`${name} balance ${fmtCcd(bal)} — fund via faucet (see SETUP.md)`);
      else pass(`${name} ${keys.address.slice(0, 12)}… ${fmtCcd(bal)}`);
    } catch (err) {
      fail(`${name} balance lookup failed: ${(err as Error).message}`);
    }
  }

  console.log('[setup] registry + card...');
  try {
    const agents = await listAgentsByOwner(seller.address, 'testnet');
    const active = agents.filter((a) => a.status === 'Active');
    if (active.length === 0) {
      fail('seller not registered yet — run: npm run register-agent -- --phase1, push card, then --phase2');
    } else {
      const agent = active.sort((a, b) => b.token_id - a.token_id)[0];
      pass(`seller registered: token_id=${agent.token_id} status=Active`);
      const v = await verifySellerCard(cardUrl, agent.metadata_hash_hex);
      if (v.match) pass('served card SHA-256 matches on-chain metadata_hash');
      else fail(`card hash mismatch: ${v.detail} — push the current public/agent-card.json`);
    }
  } catch (err) {
    fail(`registry check failed: ${(err as Error).message}`);
  }

  console.log(ok ? '[setup] ALL CHECKS PASSED ✔' : '[setup] SOME CHECKS FAILED ✘');
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error('[setup] fatal:', (err as Error).message);
  process.exit(1);
});
