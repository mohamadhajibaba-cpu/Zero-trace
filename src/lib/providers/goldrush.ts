import "server-only";

import type { NetworkId } from "@/lib/config";
import { ProviderError } from "./http";
import type {
  HealthResult,
  HolderRecord,
  ProviderAdapter,
  RequestContext,
  WalletSnapshot,
} from "./types";

/**
 * Reserved Goldrush adapter slot.
 *
 * Deliberately NOT activated. No discovery or balance requests are sent to
 * Goldrush in this build. The slot exists so an operator can wire a verified
 * multichain verification endpoint later without touching the scan engine.
 */
export class GoldrushAdapter implements ProviderAdapter {
  readonly id = "goldrush" as const;
  private apiKey: string | null = null;

  setKey(apiKey: string | null): void {
    this.apiKey = apiKey;
  }

  supportsDiscovery(): boolean {
    return false;
  }

  supportsBalances(_network: NetworkId): boolean {
    return false;
  }

  private notActivated(): ProviderError {
    return new ProviderError(
      "The Goldrush adapter is reserved but not activated in this build. No Goldrush requests are sent.",
      "NOT_ACTIVATED",
    );
  }

  async getHolders(): Promise<HolderRecord[]> {
    throw this.notActivated();
  }

  async getWallet(_network: NetworkId, _address: string, _ctx: RequestContext): Promise<WalletSnapshot> {
    throw this.notActivated();
  }

  async health(): Promise<HealthResult> {
    return {
      ok: false,
      status: "not-activated",
      message: this.apiKey
        ? "GOLDRUSH_API_KEY is stored, but the Goldrush adapter is not activated. No requests are sent."
        : "Goldrush is a reserved adapter slot and is not activated in this build.",
      details: { activated: false, discovery: false, balance: false },
    };
  }
}

export const goldrush = new GoldrushAdapter();
