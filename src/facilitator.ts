/**
 * VeriFact — self-hosted x402 facilitator for Concordium testnet.
 *
 * The facilitator is the only party that pays network fees: it verifies the
 * buyer's partially-signed V1 sponsored transaction (9 rules), adds its own
 * sponsor signature, submits to the chain, and waits for ConcordiumBFT
 * finalization (~10s). The buyer settles in test CCD and never holds CCD
 * for gas — that is the sponsored-transaction story in one component.
 *
 * It runs IN-PROCESS inside the seller (LocalFacilitatorClient implements
 * the standard FacilitatorClient interface), so the seller's x402
 * middleware can use it with zero extra services. In production this
 * becomes a standalone service with its own CCD float (see
 * docs/PATH_TO_PRODUCTION.md).
 */
import type { FacilitatorClient } from '@x402/core/server';
import type {
  PaymentPayload,
  PaymentRequirements,
  SettleResponse,
  SupportedResponse,
  VerifyResponse,
} from '@x402/core/types';
import {
  CONCORDIUM_TESTNET_CAIP2,
  getConcordiumGrpcUrl,
  parseGrpcUrl,
  toConcordiumFacilitatorSigner,
} from '@x402/concordium';
import { ExactConcordiumScheme } from '@x402/concordium/exact/facilitator';
import { TESTNET_CAIP2 } from './config.js';
import type { RoleKeys } from './chain.js';

export class LocalFacilitatorClient implements FacilitatorClient {
  private readonly scheme: ExactConcordiumScheme;
  private readonly sponsorAddress: string;

  constructor(facilitatorKeys: RoleKeys) {
    const grpcUrl = getConcordiumGrpcUrl(CONCORDIUM_TESTNET_CAIP2);
    const [host, port] = parseGrpcUrl(grpcUrl);
    const signer = toConcordiumFacilitatorSigner(
      facilitatorKeys.address,
      facilitatorKeys.privateKey,
      { host, port, useTls: true },
    );
    this.scheme = new ExactConcordiumScheme({ signer });
    this.sponsorAddress = facilitatorKeys.address;
  }

  verify(
    paymentPayload: PaymentPayload,
    paymentRequirements: PaymentRequirements,
  ): Promise<VerifyResponse> {
    return this.scheme.verify(paymentPayload, paymentRequirements);
  }

  settle(
    paymentPayload: PaymentPayload,
    paymentRequirements: PaymentRequirements,
  ): Promise<SettleResponse> {
    return this.scheme.settle(paymentPayload, paymentRequirements);
  }

  async getSupported(): Promise<SupportedResponse> {
    const extra = this.scheme.getExtra(TESTNET_CAIP2) ?? {};
    return {
      kinds: [
        {
          x402Version: 2,
          scheme: 'exact',
          network: TESTNET_CAIP2,
          extra,
        },
      ],
      extensions: [],
      signers: { [TESTNET_CAIP2]: [this.sponsorAddress] },
    };
  }
}

/** The canonical testnet CAIP-2 id, re-exported for route configs. */
export { CONCORDIUM_TESTNET_CAIP2 };
