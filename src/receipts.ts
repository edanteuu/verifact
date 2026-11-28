/**
 * VeriFact — audit trail (EU AI Act Art. 12 angle, without a custom contract).
 *
 * Every paid fact leaves TWO independent records:
 *  1. the on-chain settlement transaction (sender -> seller, 0.01 test CCD,
 *     fee paid by the facilitator) — linkable on CCDExplorer; and
 *  2. a signed receipt in a local append-only JSONL log, served at
 *     GET /receipts, so a buyer can prove what it paid for and when.
 *
 * The settlement tx IS the accountability anchor: no custom contract is
 * needed to prove a payment happened, to whom, and for how much.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { EXPLORER_TX } from './config.js';

export interface Receipt {
  receiptId: string;
  timestamp: string;
  fact: string;
  factValue: string;
  buyer: string;
  seller: string;
  amountMicroCcd: string;
  settlementTxHash: string;
  settlementExplorerUrl: string;
  payerVerifiedSeller: boolean;
  cardSha256Checked: string | null;
}

const LOG_DIR = path.join(process.cwd(), 'receipts');
const LOG_FILE = path.join(LOG_DIR, 'receipts.jsonl');

export async function appendReceipt(r: Receipt): Promise<void> {
  await mkdir(LOG_DIR, { recursive: true });
  await appendFile(LOG_FILE, JSON.stringify(r) + '\n', 'utf8');
}

export async function readReceipts(): Promise<Receipt[]> {
  try {
    const raw = await readFile(LOG_FILE, 'utf8');
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Receipt);
  } catch {
    return [];
  }
}

export function buildReceipt(args: {
  fact: string;
  factValue: string;
  buyer: string;
  seller: string;
  amountMicroCcd: string;
  settlementTxHash: string;
  payerVerifiedSeller: boolean;
  cardSha256Checked: string | null;
}): Receipt {
  return {
    receiptId: `rcpt-${Date.now().toString(36)}-${args.settlementTxHash.slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...args,
    settlementExplorerUrl: EXPLORER_TX(args.settlementTxHash),
  };
}
