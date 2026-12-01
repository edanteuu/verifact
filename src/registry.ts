/**
 * VeriFact — read access to the Agent Registry via its public REST APIs.
 *
 * No keys needed. Two services:
 *  - Indexer (agent-registry-indexer.concordium.com): list/search agents.
 *  - MCP service REST twins (agent-registry-mcp.concordium.com/v1/*):
 *    badge-check + verify-agent-card. Both are plain GETs, no auth.
 *
 * Verification rule (buyer-side, fail-closed): a seller is trusted only if
 *   1. the indexer finds the agent Active under the seller's owner account,
 *   2. the badge-check reports the card hash matching on-chain, AND
 *   3. we independently re-fetch the card and recompute SHA-256 ourselves.
 * Trusting the `hash_matches_on_chain` flag alone is not enough.
 */
import { sha256Hex } from './card.js';
import { BADGE_CHECK_URL, INDEXER_URL, VERIFY_CARD_URL } from './config.js';

/**
 * GET with retries for transient network failures (timeouts, resets, 5xx).
 * A 4xx response is definitive and returns immediately. Fail-closed is
 * preserved: after all attempts the error is thrown and callers refuse.
 */
export async function fetchWithRetry(
  url: string,
  attempts = 3,
  timeoutMs = 20_000,
): Promise<Response> {
  let lastErr: Error | null = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.status >= 500 && i < attempts - 1) {
        lastErr = new Error(`HTTP ${res.status}`);
      } else {
        return res;
      }
    } catch (err) {
      lastErr = err as Error;
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1_000 * (i + 1)));
  }
  throw lastErr ?? new Error(`fetch failed for ${url}`);
}

export interface IndexerAgent {
  network: string;
  token_id: number;
  owner_account: string;
  agent_uri: string;
  metadata_hash_hex: string;
  agent_wallet: string;
  status: 'Active' | 'Revoked';
  registered_at: string;
}

export async function listAgentsByOwner(
  ownerAccount: string,
  network = 'testnet',
): Promise<IndexerAgent[]> {
  const res = await fetchWithRetry(
    `${INDEXER_URL}/agents?network=${network}&owner=${encodeURIComponent(ownerAccount)}&limit=100`,
  );
  if (!res.ok) throw new Error(`Indexer lookup failed: HTTP ${res.status}`);
  const data = (await res.json()) as { agents: IndexerAgent[] };
  return data.agents ?? [];
}

export async function getRegistryAgentCount(network = 'testnet'): Promise<number> {
  const res = await fetchWithRetry(
    `${INDEXER_URL}/agents?network=${network}&status=Active&limit=1`,
  );
  if (!res.ok) throw new Error(`Indexer count failed: HTTP ${res.status}`);
  const data = (await res.json()) as { total: number };
  return data.total;
}

export interface BadgeCheck {
  badge_valid: boolean;
  on_chain?: {
    owner_account: string;
    status: string;
    agent_uri: string;
    metadata_hash_hex: string;
  };
  checks?: Record<string, boolean>;
  issues?: { severity: string; field: string; message: string }[];
  token_id?: number;
  token_address?: string;
  network?: string;
}

/** Badge-check for one agent (by token address) or all of an account. */
export async function badgeCheck(
  id: string,
  network = 'testnet',
): Promise<BadgeCheck> {
  const res = await fetchWithRetry(
    `${BADGE_CHECK_URL}/${encodeURIComponent(id)}?network=${network}`,
  );
  if (res.status === 404) {
    return { badge_valid: false, issues: [{ severity: 'error', field: 'registry', message: 'agent not found in registry' }] };
  }
  if (!res.ok) throw new Error(`Badge-check failed: HTTP ${res.status}`);
  return (await res.json()) as BadgeCheck;
}

export interface VerifyCardResult {
  match: boolean;
  on_chain_hash?: string;
  fetched_hash?: string;
  detail: string;
}

/**
 * Full independent verification of a seller:
 * fetch the card ourselves, hash the exact bytes, compare with on-chain.
 */
export async function verifySellerCard(
  agentUri: string,
  expectedHashHex: string,
): Promise<VerifyCardResult> {
  const res = await fetchWithRetry(agentUri);
  if (!res.ok) {
    return { match: false, detail: `card URL did not return HTTP 200 (got ${res.status})` };
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  const mine = sha256Hex(bytes);
  return {
    match: mine.toLowerCase() === expectedHashHex.toLowerCase(),
    on_chain_hash: expectedHashHex,
    fetched_hash: mine,
    detail:
      mine.toLowerCase() === expectedHashHex.toLowerCase()
        ? 'card SHA-256 matches the on-chain metadata_hash'
        : `card SHA-256 ${mine} != on-chain ${expectedHashHex}`,
  };
}

/** Hosted verify-agent-card twin (server-side re-check, for logging). */
export async function hostedVerifyAgentCard(
  tokenAddress: string,
  network = 'testnet',
): Promise<{ match: boolean; raw: unknown }> {
  const res = await fetchWithRetry(
    `${VERIFY_CARD_URL}/${encodeURIComponent(tokenAddress)}?network=${network}`,
  );
  if (!res.ok) return { match: false, raw: { httpStatus: res.status } };
  const raw = (await res.json()) as { match?: boolean };
  return { match: raw.match === true, raw };
}
