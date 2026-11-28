/**
 * VeriFact — offline + read-only smoke tests (no keys, no payments).
 *
 * Verifies:
 *  1. Token-address derivation against TWO independently known values:
 *     - testnet CIS-8004 <12802,0> token 0  -> JyP9TtQC3HCNrTYR3sc2T
 *       (from the hosted badge-check service)
 *     - mainnet CIS-8004 <10082,0> token 40 -> Mf22pFZuWLFzMWDPP4qzj
 *       (gregers.dev, public mainnet registration)
 *  2. `register` parameter encoding matches the CIS-8004 spec layout.
 *  3. Agent Card builds + hashes deterministically (same bytes twice).
 *  4. Live read-only registry endpoints (indexer + badge-check) respond.
 *
 *   npx tsx scripts/smoke-test.ts
 */
import {
  buildAgentCard,
  computeTokenAddress,
  encodeRegisterParam,
  encodeSetAgentUriParam,
  sha256Hex,
} from '../src/card.js';
import { getRegistryAgentCount, listAgentsByOwner } from '../src/registry.js';

let failures = 0;
function check(name: string, cond: boolean, extra = ''): void {
  console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
}

const t0 = computeTokenAddress(12802n, 0n, 0n);
check('testnet token address <12802,0> #0', t0 === 'JyP9TtQC3HCNrTYR3sc2T', t0);
const t40 = computeTokenAddress(10082n, 0n, 40n);
check('mainnet token address <10082,0> #40', t40 === 'Mf22pFZuWLFzMWDPP4qzj', t40);

const card = buildAgentCard({
  name: 'VeriFact',
  description: 'test',
  ownerAccount: '3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB',
  agentWallet: '3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB',
  cardUrl: 'https://example.invalid/agent-card.json',
  serviceUrl: 'http://localhost:3001',
  skills: [{ id: 'block-height', name: 'Block height', description: 'x', tags: ['a'] }],
});
const card2 = buildAgentCard({
  name: 'VeriFact',
  description: 'test',
  ownerAccount: '3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB',
  agentWallet: '3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB',
  cardUrl: 'https://example.invalid/agent-card.json',
  serviceUrl: 'http://localhost:3001',
  skills: [{ id: 'block-height', name: 'Block height', description: 'x', tags: ['a'] }],
});
check('card deterministic (byte-identical rebuild)', card === card2);
check('card SHA-256 stable', sha256Hex(card) === sha256Hex(card2), sha256Hex(card).slice(0, 16) + '…');

// RegisterParam layout: [1][u32 uri len][uri][1][32-byte hash][0][u32 0]
const uri = 'https://example.invalid/agent-card.json';
const hash = '00'.repeat(32);
const param = encodeRegisterParam(uri, hash);
const uriLen = param.readUInt32LE(1);
check('register param: uri length prefix', param[0] === 1 && uriLen === uri.length);
check(
  'register param: hash present flag + zeros',
  param[1 + 4 + uriLen] === 1 && param.subarray(1 + 4 + uriLen + 1, 1 + 4 + uriLen + 33).every((b) => b === 0),
);
check(
  'register param: no ext ref + zero metadata',
  param[1 + 4 + uriLen + 33] === 0 && param.readUInt32LE(1 + 4 + uriLen + 34) === 0,
);
check('register param: total length', param.length === 1 + 4 + uri.length + 1 + 32 + 1 + 4, `${param.length} bytes`);

const setUri = encodeSetAgentUriParam(7n, uri, hash);
check('setAgentURI param: token id encoding', setUri[0] === 8 && setUri.readBigUInt64LE(1) === 7n);

// Live read-only checks (public GETs).
try {
  const total = await getRegistryAgentCount('testnet');
  check('indexer: testnet Active agent count', total > 1000, `total=${total}`);
} catch (err) {
  check('indexer: testnet Active agent count', false, (err as Error).message);
}
try {
  const agents = await listAgentsByOwner('3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB', 'testnet');
  check('indexer: owner lookup returns agents', agents.length > 0, `${agents.length} agents`);
  check('indexer: first agent token 0 Active', agents[0]?.token_id === 0 && agents[0]?.status === 'Active');
} catch (err) {
  check('indexer: owner lookup', false, (err as Error).message);
}

console.log(failures === 0 ? '\nSMOKE TESTS PASSED ✔' : `\n${failures} SMOKE TEST(S) FAILED ✘`);
process.exit(failures === 0 ? 0 : 1);
