/**
 * VeriFact — the facts the seller sells (0.01 test CCD each).
 *
 * Every fact is live data fetched at request time — nothing is hardcoded:
 *  - block-height: latest finalized block from the public testnet node.
 *  - ccd-price: CCD/USD from CoinGecko's free public API (no key).
 *  - agent-count: live count of Active agents in the CIS-8004 testnet
 *    registry, from the official indexer.
 *
 * A fact that cannot be fetched fails honestly (HTTP 502 with the reason)
 * instead of returning stale or invented data.
 */
import type { ConcordiumGRPCClient } from '@concordium/web-sdk';
import { getFinalizedBlockHeight } from './chain.js';
import { getRegistryAgentCount } from './registry.js';

export interface Fact {
  name: string;
  value: string;
  unit: string;
  source: string;
  fetchedAt: string;
}

export const FACT_NAMES = ['block-height', 'ccd-price', 'agent-count'] as const;
export type FactName = (typeof FACT_NAMES)[number];

export function isFactName(name: string): name is FactName {
  return (FACT_NAMES as readonly string[]).includes(name);
}

async function fetchCcdPriceUsd(): Promise<string> {
  const res = await fetch(
    'https://api.coingecko.com/api/v3/simple/price?ids=concordium&vs_currencies=usd',
    { signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } },
  );
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
  const data = (await res.json()) as { concordium?: { usd?: number } };
  const usd = data.concordium?.usd;
  if (typeof usd !== 'number') throw new Error('CoinGecko response missing concordium.usd');
  return usd.toString();
}

export async function fetchFact(
  name: FactName,
  grpc: ConcordiumGRPCClient | null,
): Promise<Fact> {
  const fetchedAt = new Date().toISOString();
  switch (name) {
    case 'block-height': {
      if (!grpc) throw new Error('testnet node unreachable from this server');
      const height = await getFinalizedBlockHeight(grpc);
      return {
        name,
        value: height.toString(),
        unit: 'blocks',
        source: 'Concordium testnet node (grpc.testnet.concordium.com:20000), last finalized block',
        fetchedAt,
      };
    }
    case 'ccd-price': {
      const usd = await fetchCcdPriceUsd();
      return {
        name,
        value: usd,
        unit: 'USD per CCD',
        source: 'CoinGecko public API (api.coingecko.com, no key)',
        fetchedAt,
      };
    }
    case 'agent-count': {
      const total = await getRegistryAgentCount('testnet');
      return {
        name,
        value: total.toString(),
        unit: 'agents',
        source: 'Concordium Agent Registry indexer (testnet, status=Active)',
        fetchedAt,
      };
    }
  }
}
