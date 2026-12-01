/**
 * VeriFact — read-only verification of the seller (no payment, no keys
 * except the seller address for the registry lookup).
 *
 * Runs the same 4 checks the buyer runs before paying, and prints a
 * verdict. Use it after registration + card push, and before recording
 * the demo video.
 *
 *   npm run verify-seller
 */
import { loadEnv, requiredEnv } from '../src/env.js';
import { badgeCheck, fetchWithRetry, listAgentsByOwner, verifySellerCard } from '../src/registry.js';
import { roleKeys } from '../src/chain.js';

loadEnv();

async function main(): Promise<void> {
  const sellerKeys = roleKeys('SELLER');
  const cardUrl = requiredEnv('AGENT_CARD_URL');
  let ok = true;

  console.log('[verify] 1/4 — fetch Agent Card...');
  let cardRes: Response;
  try {
    cardRes = await fetchWithRetry(cardUrl);
  } catch (err) {
    console.error(`[verify] FAIL: could not fetch card after retries (${(err as Error).message})`);
    process.exit(1);
  }
  if (!cardRes.ok) {
    console.error(`[verify] FAIL: card URL HTTP ${cardRes.status}`);
    process.exit(1);
  }
  const cardBytes = Buffer.from(await cardRes.arrayBuffer());
  console.log(`[verify] card fetched (${cardBytes.length} bytes)`);

  console.log('[verify] 2/4 — registry lookup (indexer, testnet)...');
  const agents = await listAgentsByOwner(sellerKeys.address, 'testnet');
  const active = agents.filter((a) => a.status === 'Active');
  if (active.length === 0) {
    console.error('[verify] FAIL: no Active agent for the seller account');
    process.exit(1);
  }
  const agent = active.sort((a, b) => b.token_id - a.token_id)[0];
  console.log(`[verify] token_id=${agent.token_id} status=Active uri=${agent.agent_uri}`);
  if (agent.agent_uri !== cardUrl) {
    console.error('[verify] FAIL: on-chain agent_uri does not match AGENT_CARD_URL');
    ok = false;
  }

  console.log('[verify] 3/4 — SHA-256 of served card vs on-chain metadata_hash...');
  const v = await verifySellerCard(cardUrl, agent.metadata_hash_hex);
  console.log(`[verify] ${v.detail}`);
  if (!v.match) ok = false;

  console.log('[verify] 4/4 — hosted badge-check...');
  const badge = await badgeCheck(sellerKeys.address, 'testnet');
  const entry = (
    badge as unknown as { agents?: { token_id: number; badge_valid: boolean }[] }
  ).agents?.find((a) => a.token_id === agent.token_id);
  console.log(`[verify] badge_valid for token ${agent.token_id}: ${entry?.badge_valid === true}`);
  if (!entry?.badge_valid) ok = false;

  console.log(ok ? '[verify] VERDICT: SELLER VERIFIED ✔' : '[verify] VERDICT: FAILED ✘ — see above');
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error('[verify] fatal:', (err as Error).message);
  process.exit(1);
});
