/**
 * VeriFact — refusal-case demo runner (for the video's 0:25–0:40 segment).
 *
 *   npm run demo:refusals
 *   npm run demo:refusals -- --hash-mismatch   (after the tamper push, see below)
 *
 * Runs the real buyer against three hostile setups and asserts it refuses
 * BEFORE paying. No payment is ever constructed in these cases, so no
 * funded accounts are needed — only a .env with the three role addresses
 * (dummy buyer keys are fine; refusals exit before signing).
 *
 * Cases:
 *   1. Unregistered seller      → REFUSED: no Active CIS-8004 agent found
 *   2. Impersonated card URL    → REFUSED: on-chain agent_uri != expected card URL
 *      (needs the real seller registered; reports SKIP until phase 2 is done)
 *   3. Card URL gone (HTTP 404) → REFUSED: agent card URL returned HTTP 404
 *   4. Tampered hosted card     → REFUSED: card hash mismatch
 *      Only with --hash-mismatch. This is the genuine step-3 path: the card
 *      at the REGISTERED URL was altered. Sequence: Muse pushes a tampered
 *      card to the repo (same URL), waits for the raw CDN to serve the new
 *      bytes, then this case runs the buyer against the real URL and expects
 *      the hash-mismatch refusal. Afterwards Muse pushes the real card back
 *      and `npm run verify-seller` must be green again.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { loadEnv } from '../src/env.js';

loadEnv();

const HASH_MISMATCH_MODE = process.argv.includes('--hash-mismatch');

/** A format-valid dummy Concordium address (50-char base58, unregistered). */
function dummyAddress(): string {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const bytes = randomBytes(49);
  let out = '3';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

function dummyKey(): string {
  return randomBytes(32).toString('hex');
}

interface BuyerRun {
  code: number;
  output: string;
}

function runBuyer(envOverrides: Record<string, string>): Promise<BuyerRun> {
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['tsx', 'src/buyer.ts', 'block-height'], {
      env: { ...process.env, ...envOverrides },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (d) => { output += d.toString(); });
    child.stderr.on('data', (d) => { output += d.toString(); });
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code: code ?? 1, output }));
  });
}

async function fetchRealCard(): Promise<Record<string, unknown> | null> {
  const url = process.env.AGENT_CARD_URL;
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  console.log('=== VeriFact refusal cases — the buyer must refuse BEFORE paying ===');

  const realCard = await fetchRealCard();
  const baseCard: Record<string, unknown> = realCard ?? {
    name: 'VeriFact',
    description: 'Pay-per-fact agent (demo card).',
  };
  const tamperedCard = {
    ...baseCard,
    description: `${String(baseCard.description ?? '')} [tampered: price changed by an attacker]`,
  };
  console.log(
    realCard
      ? '[refusals] using the real hosted card as the tamper base.'
      : '[refusals] real card not fetchable here — using a synthesized demo card (refusal paths are identical).',
  );

  const server = createServer((req, res) => {
    if (req.url === '/card.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(baseCard));
    } else if (req.url === '/tampered.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(tamperedCard));
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const local = `http://127.0.0.1:${port}`;

  const buyerEnv = {
    BUYER_ADDRESS: process.env.BUYER_ADDRESS ?? dummyAddress(),
    BUYER_PRIVATE_KEY: process.env.BUYER_PRIVATE_KEY ?? dummyKey(),
  };

  let failures = 0;
  const report = (label: string, verdict: 'PASS' | 'FAIL' | 'SKIP', detail: string): void => {
    console.log(`\n[refusals] case ${label}: ${verdict} — ${detail}`);
    if (verdict === 'FAIL') failures += 1;
  };

  try {
    // Case 1 — unregistered seller.
    console.log('\n[refusals] case 1: unregistered seller (fresh dummy owner)...');
    const c1 = await runBuyer({
      ...buyerEnv,
      SELLER_ADDRESS: dummyAddress(),
      SELLER_PRIVATE_KEY: dummyKey(),
      AGENT_CARD_URL: `${local}/card.json`,
    });
    process.stdout.write(c1.output);
    report(
      '1 (unregistered)',
      c1.code === 1 && c1.output.includes('no Active CIS-8004 agent found') ? 'PASS' : 'FAIL',
      'buyer must refuse at registry lookup',
    );

    // Case 2 — impersonated card URL (tampered card served from a wrong URL).
    console.log('\n[refusals] case 2: impersonated card URL (tampered card, wrong host)...');
    const realSeller = process.env.SELLER_ADDRESS;
    if (!realSeller) {
      report('2 (impersonated URL)', 'SKIP', 'SELLER_ADDRESS not set — run after phase 2 registration');
    } else {
      const c2 = await runBuyer({
        ...buyerEnv,
        SELLER_ADDRESS: realSeller,
        SELLER_PRIVATE_KEY: process.env.SELLER_PRIVATE_KEY ?? dummyKey(),
        AGENT_CARD_URL: `${local}/tampered.json`,
      });
      process.stdout.write(c2.output);
      if (c2.output.includes('no Active CIS-8004 agent found')) {
        report('2 (impersonated URL)', 'SKIP', 'seller not registered yet — re-run after phase 2');
      } else {
        report(
          '2 (impersonated URL)',
          c2.code === 1 && c2.output.includes('agent_uri') ? 'PASS' : 'FAIL',
          'buyer must refuse because the card URL is not the on-chain agent_uri',
        );
      }
    }

    // Case 3 — card URL gone.
    console.log('\n[refusals] case 3: card URL returns 404...');
    const c3 = await runBuyer({
      ...buyerEnv,
      SELLER_ADDRESS: realSeller ?? dummyAddress(),
      SELLER_PRIVATE_KEY: process.env.SELLER_PRIVATE_KEY ?? dummyKey(),
      AGENT_CARD_URL: `${local}/missing`,
    });
    process.stdout.write(c3.output);
    report(
      '3 (card 404)',
      c3.code === 1 && c3.output.includes('HTTP 404') ? 'PASS' : 'FAIL',
      'buyer must refuse when the card cannot be fetched',
    );

    // Case 4 — tampered hosted card (step-3 hash mismatch), coordinated mode.
    if (HASH_MISMATCH_MODE) {
      console.log('\n[refusals] case 4: tampered hosted card (hash mismatch)...');
      const c4 = await runBuyer({ ...buyerEnv });
      process.stdout.write(c4.output);
      report(
        '4 (hash mismatch)',
        c4.code === 1 && c4.output.includes('card hash mismatch') ? 'PASS' : 'FAIL',
        'buyer must refuse at SHA-256 comparison (requires the tamper push first)',
      );
    } else {
      console.log(
        '\n[refusals] case 4 (hash mismatch) not run. To record it: Muse pushes a tampered card to the repo, waits for the raw CDN, then run: npm run demo:refusals -- --hash-mismatch. Afterwards Muse restores the real card and verify-seller must be green.',
      );
    }
  } finally {
    server.close();
  }

  console.log(
    failures === 0
      ? '\n[refusals] DONE ✔ — every hostile setup was refused before any payment.'
      : `\n[refusals] DONE with ${failures} FAIL — see output above.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('[refusals] fatal:', (err as Error).message);
  process.exit(1);
});
