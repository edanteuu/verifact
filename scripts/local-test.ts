/**
 * VeriFact — local end-to-end test (no funded accounts needed).
 *
 *   npm run test:local
 *
 * Uses fresh format-valid dummy addresses + random keys (never funded,
 * no transactions are ever sent). Verifies everything that does not
 * require a real registration:
 *   T1  testnet node reachable (native gRPC, gRPC-web fallback)
 *   T2  all three facts fetch live data
 *   T3  phase-1 Agent Card builds deterministically
 *   T4  seller boots and answers /health
 *   T5  unpaid request → HTTP 402 with correct x402 requirements
 *       (exact scheme, testnet CAIP-2, 10000 microCCD, CCD, payTo,
 *        facilitator feePayer)
 *   T6  Agent Card served byte-exact (SHA-256 matches)
 *   T7  buyer REFUSES an unregistered seller (registry step)
 *   T8  buyer REFUSES when the card URL 404s (card-fetch step)
 *
 * The payment + settlement path needs funded testnet accounts and a
 * real CIS-8004 registration — see SETUP.md steps 5–8 and
 * `npm run demo`. This test backs up and restores any existing
 * public/agent-card.json, so it is safe to run at any time.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AccountAddress } from '@concordium/web-sdk';
import { buildAgentCard, sha256Hex } from '../src/card.js';
import { getFinalizedBlockHeight, resolveGrpcClient } from '../src/chain.js';
import { fetchFact, FACT_NAMES } from '../src/facts.js';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58Encode(buf: Buffer): string {
  let n = 0n;
  for (const b of buf) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) { out = BASE58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b !== 0) break; out = '1' + out; }
  return out || '1';
}
function genAddress(): string {
  const payload = Buffer.concat([Buffer.from([1]), randomBytes(32)]);
  const checksum = createHash('sha256').update(createHash('sha256').update(payload).digest()).digest().subarray(0, 4);
  const addr = base58Encode(Buffer.concat([payload, checksum]));
  AccountAddress.fromBase58(addr); // throws if invalid format
  return addr;
}
const genKey = (): string => randomBytes(32).toString('hex');

const results: { name: string; ok: boolean; detail: string }[] = [];
function record(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✔' : '✘'} ${name} — ${detail}`);
}

const PORT = 3101;
const BASE = `http://localhost:${PORT}`;
const CARD_URL_LOCAL = `${BASE}/.well-known/agent-card.json`;
const CARD_URL_GITHUB = 'https://raw.githubusercontent.com/edanteuu/verifact/main/public/agent-card.json';
const CARD_PATH = path.join(process.cwd(), 'public', 'agent-card.json');

const seller = { address: genAddress(), key: genKey() };
const buyer = { address: genAddress(), key: genKey() };
const facilitator = { address: genAddress(), key: genKey() };

function childEnv(cardUrl: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    SELLER_ADDRESS: seller.address, SELLER_PRIVATE_KEY: seller.key,
    BUYER_ADDRESS: buyer.address, BUYER_PRIVATE_KEY: buyer.key,
    FACILITATOR_ADDRESS: facilitator.address, FACILITATOR_PRIVATE_KEY: facilitator.key,
    AGENT_CARD_URL: cardUrl, SELLER_PORT: String(PORT), SELLER_BASE_URL: BASE,
  };
}

function runCapture(cmd: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = 90_000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve({ code: -1, out: out + '\n[TIMEOUT]' }); }, timeoutMs);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out }); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, out: out + String(err) }); });
  });
}

async function killTree(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null) return;
  const pid = child.pid;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try { process.kill(-pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
  await new Promise((r) => setTimeout(r, 2_000));
  try { process.kill(-pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
}

async function waitHealth(timeoutMs = 45_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(3_000) });
      if (res.ok) return true;
    } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return false;
}

let sellerProc: ChildProcess | null = null;
let cardBackup: Buffer | null = null;

async function main(): Promise<void> {
  console.log(`[test] dummy seller=${seller.address}`);
  console.log(`[test] dummy buyer=${buyer.address}`);
  console.log(`[test] dummy facilitator=${facilitator.address}`);

  // T1 — gRPC reachability (native transport, gRPC-web fallback)
  const grpc = await resolveGrpcClient();
  if (grpc) {
    try {
      const height = await getFinalizedBlockHeight(grpc);
      record('T1 gRPC node reachable', true, `last finalized block ${height}`);
    } catch (err) {
      record('T1 gRPC node reachable', false, (err as Error).message.slice(0, 160));
    }
  } else {
    record('T1 gRPC node reachable', false, 'both transports unreachable from this machine (environment limit; demo machine verified reachable)');
  }

  // T2 — live facts
  for (const name of FACT_NAMES) {
    try {
      const fact = await fetchFact(name, grpc);
      record(`T2 fact ${name}`, true, `${fact.value} ${fact.unit} (${fact.source.slice(0, 60)}…)`);
    } catch (err) {
      record(`T2 fact ${name}`, false, (err as Error).message.slice(0, 160));
    }
  }

  // T3 — phase-1 card build (mirrors register-agent phase 1 input)
  if (existsSync(CARD_PATH)) cardBackup = readFileSync(CARD_PATH);
  const card = buildAgentCard({
    name: 'VeriFact',
    description: 'Pay-per-fact oracle agent on Concordium testnet. Sells one verified on-chain fact per x402 payment (0.01 test CCD), with the network fee sponsored by its facilitator. Buyers verify this card against the CIS-8004 registry before paying.',
    ownerAccount: seller.address,
    agentWallet: seller.address,
    cardUrl: CARD_URL_LOCAL,
    serviceUrl: BASE,
    skills: [
      { id: 'block-height', name: 'Latest finalized block height', description: 'Returns the latest finalized block height on Concordium testnet, live from the node.', tags: ['concordium', 'chain-data', 'block'] },
      { id: 'ccd-price', name: 'CCD price in USD', description: 'Returns the live CCD/USD price from CoinGecko.', tags: ['price', 'ccd', 'market-data'] },
      { id: 'agent-count', name: 'Registered agent count', description: 'Returns the live count of Active agents in the CIS-8004 testnet registry.', tags: ['concordium', 'registry', 'agents'] },
    ],
  });
  writeFileSync(CARD_PATH, card, 'utf8');
  const cardHash = sha256Hex(card);
  record('T3 phase-1 card build', true, `sha256 ${cardHash.slice(0, 16)}… (${card.length} bytes)`);

  // T4 — seller boot
  sellerProc = spawn('npx', ['tsx', 'src/seller.ts'], {
    env: childEnv(CARD_URL_LOCAL),
    detached: process.platform !== 'win32',
  });
  let sellerLog = '';
  sellerProc.stdout?.on('data', (d) => { sellerLog += d.toString(); });
  sellerProc.stderr?.on('data', (d) => { sellerLog += d.toString(); });
  const healthy = await waitHealth();
  record('T4 seller boot + /health', healthy, healthy ? 'healthy' : `log tail: ${sellerLog.slice(-300)}`);
  if (!healthy) throw new Error('seller failed to boot');

  // T5 — unpaid request → 402 shape
  const res402 = await fetch(`${BASE}/facts/block-height`, { signal: AbortSignal.timeout(15_000) });
  const body402 = await res402.text();
  const prHeader = res402.headers.get('payment-required') ?? res402.headers.get('PAYMENT-REQUIRED');
  let reqObj: Record<string, unknown> | null = null;
  if (prHeader) { try { reqObj = JSON.parse(Buffer.from(prHeader, 'base64').toString('utf8')); } catch { /* ignore */ } }
  if (!reqObj) { try { reqObj = JSON.parse(body402); } catch { /* ignore */ } }
  const accepts = (reqObj?.accepts as Record<string, unknown>[] | undefined)?.[0];
  const extra = (accepts?.extra ?? {}) as Record<string, unknown>;
  const checks = {
    status402: res402.status === 402,
    scheme: accepts?.scheme === 'exact',
    network: typeof accepts?.network === 'string' && (accepts.network as string).startsWith('ccd:4221'),
    amount: String((accepts?.amount as string | number | undefined) ?? (accepts?.price as { amount?: string } | undefined)?.amount ?? '') === '10000',
    asset: ((accepts?.asset as string | undefined) ?? (accepts?.price as { asset?: string } | undefined)?.asset) === 'CCD',
    payTo: accepts?.payTo === seller.address,
    feePayer: extra.feePayer === facilitator.address,
  };
  record('T5 unpaid → 402 + requirements', Object.values(checks).every(Boolean), JSON.stringify(checks));

  // T6 — card serving byte-exact
  const cardRes = await fetch(CARD_URL_LOCAL, { signal: AbortSignal.timeout(10_000) });
  const served = Buffer.from(await cardRes.arrayBuffer());
  record('T6 card served byte-exact', cardRes.status === 200 && sha256Hex(served) === cardHash, `HTTP ${cardRes.status}, ${served.length} bytes`);

  // T7 — buyer refusal: unregistered seller (registry step)
  const t7 = await runCapture('npx', ['tsx', 'src/buyer.ts', 'block-height', BASE], childEnv(CARD_URL_LOCAL));
  const t7ok = t7.code === 1 && /REFUSED: no Active CIS-8004 agent found/.test(t7.out);
  record('T7 buyer refuses unregistered seller', t7ok, `exit ${t7.code}; ${t7.out.split('\n').filter((l) => l.includes('REFUSED')).join(' | ').slice(0, 200) || t7.out.slice(-200)}`);

  // T8 — buyer refusal at the card-fetch step (current live GitHub state:
  // card not published yet → HTTP 404; an unreachable host refuses too —
  // both are correct fail-closed behavior)
  const t8 = await runCapture('npx', ['tsx', 'src/buyer.ts', 'block-height', BASE], childEnv(CARD_URL_GITHUB), 120_000);
  const t8ok = t8.code === 1 && /REFUSED: (agent card URL returned HTTP 404|could not fetch agent card)/.test(t8.out);
  record('T8 buyer refuses at card-fetch step (unpublished card)', t8ok, `exit ${t8.code}; ${t8.out.split('\n').filter((l) => l.includes('REFUSED')).join(' | ').slice(0, 200) || t8.out.slice(-200)}`);
}

main()
  .catch((err) => { record('FATAL', false, (err as Error).message); })
  .finally(async () => {
    if (sellerProc) await killTree(sellerProc);
    try {
      if (cardBackup) writeFileSync(CARD_PATH, cardBackup);
      else rmSync(CARD_PATH, { force: true });
    } catch { /* ignore */ }
    const restored = cardBackup ? existsSync(CARD_PATH) && readFileSync(CARD_PATH).equals(cardBackup) : !existsSync(CARD_PATH);
    record('CLEANUP card file restored', restored, cardBackup ? 'original card restored' : 'test card removed');
    const passed = results.filter((r) => r.ok).length;
    console.log(`\n=== LOCAL TEST: ${passed}/${results.length} passed ===`);
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  });
