/**
 * VeriFact — Agent Card construction + CIS-8004 `register` parameter encoding.
 *
 * Pure functions (no network, no keys): fully testable offline.
 *
 * Agent Card format: A2A-compatible JSON. The `capabilities.extensions`
 * block carries the Concordium badge (the form the registry's badge-check
 * expects since the 2026 badge format migration; the legacy top-level
 * `concordium` block still verifies but emits a warning, so we use the
 * extension form from the start).
 *
 * The SHA-256 of the EXACT served bytes is anchored on-chain as
 * `metadata_hash`. Any whitespace change breaks verification, so the card
 * is generated once, saved byte-exact, and never reformatted.
 *
 * `register` parameter encoding is CIS-8004 §RegisterParam:
 *   RegisterParam ::= (agent_uri: OptionalString)
 *                     (metadata_hash: OptionalHash256)
 *                     (external_reference: OptionalExtRef)
 *                     (m: Byte⁴) (initial_metadata: MetadataEntryᵐ)
 * with OptionalX = 1 presence byte + value, String = 4-byte LE length +
 * UTF-8, Hash256 = 32 raw bytes. We register with no external reference
 * and no initial metadata (agentWallet defaults to the sender on mint).
 */
import { createHash } from 'node:crypto';
import {
  BADGE_EXTENSION_URI,
  CIS8004_CONTRACT,
  CIS8_CONTRACT,
  TESTNET_CAIP2,
  TESTNET_GENESIS_HASH,
} from './config.js';

export interface AgentCardInput {
  name: string;
  description: string;
  ownerAccount: string;
  agentWallet: string;
  cardUrl: string;
  serviceUrl: string;
  skills: { id: string; name: string; description: string; tags: string[] }[];
  version?: string;
  /** Real CIS-2 token address — only known AFTER on-chain registration. */
  tokenAddress?: string;
}

/** Build the canonical Agent Card JSON string (2-space indent, trailing newline). */
export function buildAgentCard(input: AgentCardInput): string {
  const card = {
    name: input.name,
    description: input.description,
    version: input.version ?? '1.0.0',
    provider: {
      organization: 'VeriFact (solo build by @URSAprotocol)',
      url: 'https://github.com/edanteuu/verifact',
    },
    skills: input.skills,
    services: [
      {
        name: 'facts',
        description: 'Pay-per-fact oracle: one verified on-chain fact per x402 payment.',
        url: `${input.serviceUrl}/facts`,
        protocol: 'x402',
      },
      {
        name: 'agent-card',
        description: 'This Agent Card, served byte-exact.',
        url: input.cardUrl,
        protocol: 'https',
      },
    ],
    capabilities: {
      extensions: [
        {
          uri: BADGE_EXTENSION_URI,
          description:
            'Concordium badge: this agent is registered in the CIS-8004 Agent Registry on Concordium testnet.',
          params: {
            tokenAddress:
              input.tokenAddress ??
              `ccd:${TESTNET_GENESIS_HASH}/cis-2:<token-address-after-registration>`,
            chain: TESTNET_CAIP2,
            ownerAccount: input.ownerAccount,
            contracts: {
              cis8004: `${CIS8004_CONTRACT.index},${CIS8004_CONTRACT.subindex}`,
              cis8: `${CIS8_CONTRACT.index},${CIS8_CONTRACT.subindex}`,
            },
            verifyUrl: 'https://agent-registry-mcp.concordium.com/v1/badge-check',
            verify: `Resolve tokenAddress via CIS-8004 agent_of; confirm owner + status is Active + card SHA-256 equals metadata_hash.`,
          },
        },
      ],
    },
  };
  return JSON.stringify(card, null, 2) + '\n';
}

/** SHA-256 hex of the exact card bytes. */
export function sha256Hex(bytes: string | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Encode the CIS-8004 `register` parameter for a native agent
 * (agent_uri + metadata_hash, no external reference, no initial metadata).
 */
export function encodeRegisterParam(agentUri: string, metadataHashHex: string): Buffer {
  const hash = Buffer.from(metadataHashHex, 'hex');
  if (hash.length !== 32) {
    throw new Error(`metadata_hash must be 32 bytes, got ${hash.length}`);
  }
  const uriBytes = Buffer.from(agentUri, 'utf8');
  if (uriBytes.length > 4096) {
    throw new Error('agent_uri exceeds the 4096-byte registry limit');
  }
  const out: Buffer[] = [];
  // OptionalString agent_uri: present (1) + String (u32 LE len + bytes).
  out.push(Buffer.from([1]));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(uriBytes.length, 0);
  out.push(len, uriBytes);
  // OptionalHash256 metadata_hash: present (1) + 32 bytes.
  out.push(Buffer.from([1]), hash);
  // OptionalExtRef external_reference: absent (0).
  out.push(Buffer.from([0]));
  // m = 0 initial metadata entries (u32 LE).
  out.push(Buffer.alloc(4));
  return Buffer.concat(out);
}

/**
 * Encode the CIS-8004 `setAgentURI` parameter:
 *   SetAgentURIParam ::= (token_id: AgentTokenId)
 *                        (agent_uri: OptionalString)
 *                        (metadata_hash: OptionalHash256)
 */
export function encodeSetAgentUriParam(
  tokenId: bigint,
  agentUri: string,
  metadataHashHex: string,
): Buffer {
  const hash = Buffer.from(metadataHashHex, 'hex');
  if (hash.length !== 32) {
    throw new Error(`metadata_hash must be 32 bytes, got ${hash.length}`);
  }
  const uriBytes = Buffer.from(agentUri, 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(uriBytes.length, 0);
  const tokenIdBuf = Buffer.alloc(9);
  tokenIdBuf.writeUInt8(8, 0);
  tokenIdBuf.writeBigUInt64LE(tokenId, 1);
  return Buffer.concat([
    tokenIdBuf,
    Buffer.from([1]),
    len,
    uriBytes,
    Buffer.from([1]),
    hash,
  ]);
}

/**
 * Compute the Base58Check CIS-2 token address for a (contract, token_id)
 * triple — the same derivation the MCP `token_address` tool and the
 * web-sdk's `tokenAddressToBase58` perform:
 *   0x02 || uleb128(contractIndex) || uleb128(subindex) || tokenIdBytes
 * where a U64 token id is 8 little-endian bytes (no length prefix —
 * verified by decoding two known-good addresses: testnet <12802,0> #0
 * decodes to 02 8264 00 0000000000000000, mainnet <10082,0> #40 to
 * 02 e24e 00 2800000000000000), then Base58Check encoded.
 */
export function computeTokenAddress(
  contractIndex: bigint,
  contractSubindex: bigint,
  tokenId: bigint,
): string {
  const tokenIdBytes = Buffer.alloc(8);
  tokenIdBytes.writeBigUInt64LE(tokenId, 0);
  const payload = Buffer.concat([
    Buffer.from([2]),
    uleb128(contractIndex),
    uleb128(contractSubindex),
    tokenIdBytes,
  ]);
  const checksum = createHash('sha256')
    .update(createHash('sha256').update(payload).digest())
    .digest()
    .subarray(0, 4);
  return base58Encode(Buffer.concat([payload, checksum]));
}

function uleb128(n: bigint): Buffer {
  const out: number[] = [];
  let value = n;
  do {
    let byte = Number(value & 0x7fn);
    value >>= 7n;
    if (value !== 0n) byte |= 0x80;
    out.push(byte);
  } while (value !== 0n);
  return Buffer.from(out);
}

const BASE58_ALPHABET =
  '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Encode(buf: Buffer): string {
  let n = 0n;
  for (const b of buf) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = BASE58_ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of buf) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out || '1';
}
