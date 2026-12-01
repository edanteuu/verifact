/**
 * VeriFact — full live demo runner (for the video).
 *
 *   npm run demo
 *
 * 1. Runs the setup checks (fails fast with the fix if anything is missing).
 * 2. Starts the seller server as a child process, waits for /health.
 * 3. Runs the buyer for each fact (verify -> pay -> receipt).
 * 4. Prints the evidence bundle: settlement tx hashes + CCDExplorer links.
 * 5. Stops the seller.
 *
 * The seller must already be registered (npm run verify-seller green).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { loadEnv } from '../src/env.js';
import { FACT_NAMES } from '../src/facts.js';

loadEnv();

const SELLER_PORT = Number(process.env.SELLER_PORT ?? 3001);
const BASE = process.env.SELLER_BASE_URL ?? `http://localhost:${SELLER_PORT}`;

function run(cmd: string, args: string[], inherit = true): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: inherit ? 'inherit' : 'pipe' });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

/**
 * Kill a spawned process AND its children. `npx tsx` wraps the real node
 * server in two layers, and a plain SIGTERM to the wrapper leaves the
 * server holding the port (observed 2 Dec 2026). POSIX: signal the whole
 * process group (seller is spawned detached). Windows: taskkill /T.
 */
async function killTree(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null) return;
  const pid = child.pid;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  await new Promise((r) => setTimeout(r, 2_000));
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

async function waitForHealth(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(3_000) });
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`seller did not become healthy at ${BASE}/health within ${timeoutMs / 1000}s`);
}

async function main(): Promise<void> {
  console.log('=== VeriFact live demo ===');
  console.log('[demo] step 0 — setup checks');
  const setupCode = await run('npx', ['tsx', 'scripts/check-setup.ts']);
  if (setupCode !== 0) {
    console.error('[demo] setup checks failed — fix the items above, then re-run.');
    process.exit(setupCode);
  }

  console.log('[demo] step 1 — starting seller...');
  const seller: ChildProcess = spawn('npx', ['tsx', 'src/seller.ts'], {
    stdio: 'inherit',
    detached: process.platform !== 'win32',
  });
  try {
    await waitForHealth();
    console.log('[demo] seller healthy.');
    for (const fact of FACT_NAMES) {
      console.log(`\n[demo] step 2 — buyer buys '${fact}'`);
      const code = await run('npx', ['tsx', 'src/buyer.ts', fact, BASE]);
      if (code !== 0) {
        console.error(`[demo] buyer failed for ${fact} — stopping.`);
        process.exit(code);
      }
    }
    console.log('\n[demo] evidence bundle — receipts:');
    const receipts = await (await fetch(`${BASE}/receipts`)).json();
    console.log(JSON.stringify(receipts, null, 2));
    console.log('\n[demo] DONE ✔ — every fact was verified, paid (0.01 test CCD), and settled on-chain.');
  } finally {
    await killTree(seller);
  }
}

main().catch((err) => {
  console.error('[demo] fatal:', (err as Error).message);
  process.exit(1);
});
