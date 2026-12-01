/**
 * VeriFact — Concordium chain access via @concordium/web-sdk v12.
 *
 * One funded testnet account per role (seller / buyer / facilitator).
 * Keys come from env vars only; nothing here ever creates an identity —
 * identities are created once in the Concordium Wallet for Web (the
 * testnet IP issues identities without an ID document) — see SETUP.md.
 *
 * Transport note: the canonical transport is native gRPC to the public
 * testnet node. If the runtime's egress proxy breaks native gRPC,
 * set CONCORDIUM_GRPC_TRANSPORT=web to use the fetch-based gRPC-web
 * client against the same node instead.
 */
import {
  AccountAddress,
  buildBasicAccountSigner,
  CcdAmount,
  ConcordiumGRPCClient,
  ConcordiumGRPCWebClient,
  ContractAddress,
  Energy,
  Parameter,
  ReceiveName,
  SequenceNumber,
  Transaction,
  TransactionExpiry,
  type AccountSigner,
} from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { CIS8004_CONTRACT, TESTNET_GRPC_HOST, TESTNET_GRPC_PORT } from './config.js';

export type GrpcTransport = 'node' | 'web';

/** Build a client for the public testnet node (TLS). */
export function makeGrpcClient(transport?: GrpcTransport): ConcordiumGRPCClient {
  const t: GrpcTransport =
    transport ?? (process.env.CONCORDIUM_GRPC_TRANSPORT === 'web' ? 'web' : 'node');
  if (t === 'web') {
    return new ConcordiumGRPCWebClient(
      `https://${TESTNET_GRPC_HOST}`,
      TESTNET_GRPC_PORT,
    );
  }
  return new ConcordiumGRPCNodeClient(
    TESTNET_GRPC_HOST,
    TESTNET_GRPC_PORT,
    credentials.createSsl(),
  );
}

let resolvedClient: ConcordiumGRPCClient | null | undefined;

/**
 * Resolve a WORKING testnet client: probe native gRPC first, fall back
 * to the fetch-based gRPC-web transport (some networks/proxies block
 * native gRPC or port 20000). An explicit CONCORDIUM_GRPC_TRANSPORT
 * env var overrides the probe order. Returns null if neither transport
 * can reach the node — callers fail honestly in that case.
 */
export async function resolveGrpcClient(): Promise<ConcordiumGRPCClient | null> {
  if (resolvedClient !== undefined) return resolvedClient;
  const forced = process.env.CONCORDIUM_GRPC_TRANSPORT;
  const order: GrpcTransport[] =
    forced === 'web' ? ['web'] : forced === 'node' ? ['node'] : ['node', 'web'];
  for (const t of order) {
    try {
      const client = makeGrpcClient(t);
      await Promise.race([
        client.getConsensusStatus(),
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error('probe timeout')), 15_000),
        ),
      ]);
      resolvedClient = client;
      return client;
    } catch {
      // try the next transport
    }
  }
  resolvedClient = null;
  return null;
}

export interface RoleKeys {
  address: string;
  privateKey: string; // hex Ed25519 key from the wallet's key export
}

export function roleKeys(prefix: 'SELLER' | 'BUYER' | 'FACILITATOR'): RoleKeys {
  const address = process.env[`${prefix}_ADDRESS`];
  const rawKey = process.env[`${prefix}_PRIVATE_KEY`];
  if (!address || !rawKey) {
    throw new Error(
      `Missing ${prefix}_ADDRESS / ${prefix}_PRIVATE_KEY in .env — see SETUP.md`,
    );
  }
  // Wallet exports sometimes include a 0x prefix; the SDK wants bare hex.
  const privateKey = rawKey.startsWith('0x') ? rawKey.slice(2) : rawKey;
  return { address, privateKey };
}

export function accountSigner(keys: RoleKeys): AccountSigner {
  return buildBasicAccountSigner(keys.privateKey);
}

export function accountAddress(keys: RoleKeys): AccountAddress.Type {
  return AccountAddress.fromBase58(keys.address);
}

/** CCD balance (microCCD) of an account, via the public testnet node. */
export async function getBalanceMicroCcd(
  client: ConcordiumGRPCClient,
  address: string,
): Promise<bigint> {
  const info = await client.getAccountInfo(AccountAddress.fromBase58(address));
  return info.accountAmount.microCcdAmount;
}

/** Next sequence number (nonce) for an account. */
export async function getNextNonce(
  client: ConcordiumGRPCClient,
  address: string,
): Promise<bigint> {
  const next = await client.getNextAccountNonce(
    AccountAddress.fromBase58(address),
  );
  return SequenceNumber.toUnwrappedJSON(next.nonce);
}

/** Latest finalized block height (used by the `block-height` fact). */
export async function getFinalizedBlockHeight(
  client: ConcordiumGRPCClient,
): Promise<bigint> {
  const status = await client.getConsensusStatus();
  return status.lastFinalizedBlockHeight;
}

/**
 * Resolve a contract entrypoint's full receive name (`<contract>.<entry>`)
 * from the chain itself — no guessing the deployed contract's name.
 */
export async function getReceiveName(
  client: ConcordiumGRPCClient,
  contractIndex: bigint,
  contractSubindex: bigint,
  entrypoint: string,
): Promise<string> {
  const info = await client.getInstanceInfo(
    ContractAddress.create(contractIndex, contractSubindex),
  );
  const match = info.methods.find((m) => m.value.endsWith(`.${entrypoint}`));
  if (!match) {
    throw new Error(
      `Entrypoint '${entrypoint}' not found on <${contractIndex},${contractSubindex}>; methods: ${info.methods.map((m) => m.value).join(', ')}`,
    );
  }
  return match.value;
}

export interface SendUpdateResult {
  txHash: string;
  usedEnergy: bigint;
}
/**
 * Send an update-contract transaction (e.g. CIS-8004 `register`) and wait
 * for finalization. `parameter` is the raw serialized parameter bytes.
 * Energy is estimated with a dry-run invoke first, then padded by 25%.
 */
export async function sendUpdateContract(
  client: ConcordiumGRPCClient,
  keys: RoleKeys,
  opts: {
    contractIndex: bigint;
    contractSubindex: bigint;
    receiveName: string;
    parameter: Uint8Array;
    amountMicroCcd?: bigint;
  },
): Promise<SendUpdateResult> {
  const sender = accountAddress(keys);
  const signer = accountSigner(keys);
  const parameter = Parameter.fromBuffer(
    opts.parameter.buffer.slice(
      opts.parameter.byteOffset,
      opts.parameter.byteOffset + opts.parameter.byteLength,
    ) as ArrayBuffer,
  );
  const amount = CcdAmount.fromMicroCcd(opts.amountMicroCcd ?? 0n);
  const contract = ContractAddress.create(opts.contractIndex, opts.contractSubindex);
  const receiveName = ReceiveName.fromString(opts.receiveName);

  // Dry-run invoke to estimate energy.
  const invokeResult = await client.invokeContract({
    contract,
    method: receiveName,
    parameter,
    amount,
  });
  if (invokeResult.tag !== 'success') {
    throw new Error(
      `Contract invoke dry-run failed: ${JSON.stringify(invokeResult).slice(0, 500)}`,
    );
  }
  const usedEnergy = Energy.toUnwrappedJSON(invokeResult.usedEnergy);
  const maxEnergy = Energy.create((usedEnergy * 125n) / 100n + 1000n);

  const nonce = await getNextNonce(client, keys.address);
  const tx = Transaction.updateContract(
    {
      amount,
      address: contract,
      receiveName,
      message: parameter,
    },
    maxEnergy,
  )
    .addMetadata({
      sender,
      nonce: SequenceNumber.create(nonce),
      expiry: TransactionExpiry.fromDate(new Date(Date.now() + 10 * 60 * 1000)),
    })
    .build();

  const finalized = await Transaction.signAndFinalize(tx, signer);
  const txHash = await client.sendTransaction(finalized);
  const summary = await client.waitForTransactionFinalization(txHash);
  const outcome = (summary as unknown as { outcome?: { success?: boolean } })
    .outcome;
  // waitForTransactionFinalization resolves only on finalization; the
  // summary carries the outcome — fail loudly if the tx was rejected.
  const summaryJson = JSON.stringify(summary);
  if (outcome && outcome.success === false) {
    throw new Error(`Transaction finalized but failed: ${txHash} ${summaryJson.slice(0, 400)}`);
  }
  if (!/success/i.test(summaryJson) && !/finalized/i.test(summaryJson)) {
    throw new Error(`Unexpected finalization summary for ${txHash}: ${summaryJson.slice(0, 400)}`);
  }
  return { txHash: txHash.toString(), usedEnergy };
}

export { CIS8004_CONTRACT };
