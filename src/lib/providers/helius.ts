import "server-only";

import { NETWORK_MAP, type NetworkId } from "@/lib/config";
import { decimalToRaw } from "@/lib/decimal";
import {
  describeError,
  fetchJson,
  ProviderError,
} from "./http";
import type {
  HealthResult,
  HolderRecord,
  ProviderAdapter,
  RequestContext,
  WalletSnapshot,
} from "./types";
import { buildSnapshot, type RawAsset, type RawWallet } from "./valuation";

const HELIUS_RPC = "https://mainnet.helius-rpc.com";

interface HeliusAsset {
  id?: string;
  content?: {
    metadata?: {
      name?: string;
      symbol?: string;
      decimals?: number;
      description?: string;
    };
  };
  balance?: string;
  token_info?: {
    decimals?: number;
    symbol?: string;
    name?: string;
  };
}

interface HeliusSearchResponse {
  jsonrpc?: string;
  result?: {
    items?: HeliusAsset[];
    pagination?: { nextPage?: number | null; total?: number };
  };
  error?: { code?: number; message?: string };
}

const SOL_MINT = "So11111111111111111111111111111111111111112";

/**
 * Prepared Solana balance adapter (Helius DAS).
 *
 * IMPORTANT: Helius DAS can verify the assets of a known Solana address but it
 * cannot enumerate wealthy wallets. Solana discovery stays disabled until a
 * real token-holder indexing source is configured. DAS also does not return
 * USD prices, so every asset is reported as unpriced rather than fabricated.
 */
export class HeliusAdapter implements ProviderAdapter {
  readonly id = "helius" as const;
  private apiKey: string | null = null;

  setKey(apiKey: string | null): void {
    this.apiKey = apiKey;
  }

  supportsDiscovery(): boolean {
    return false;
  }

  supportsBalances(network: NetworkId): boolean {
    return network === "solana";
  }

  private requireKey(): string {
    if (!this.apiKey) {
      throw new ProviderError(
        "HELIUS_API_KEY is not configured. Add a Helius key on the Providers page to enable Solana balance verification.",
        "NOT_CONFIGURED",
      );
    }
    return this.apiKey;
  }

  private rpcUrl(): string {
    return `${HELIUS_RPC}/?api-key=${this.requireKey()}`;
  }

  async getHolders(): Promise<HolderRecord[]> {
    throw new ProviderError(
      "Solana discovery requires a token-holder indexing source. Helius DAS is a balance API and cannot enumerate wealthy wallets.",
      "DISCOVERY_UNSUPPORTED",
    );
  }

  async getWallet(
    network: NetworkId,
    address: string,
    ctx: RequestContext,
  ): Promise<WalletSnapshot> {
    if (network !== "solana") {
      throw new ProviderError(
        `Helius only supports Solana, not ${network}`,
        "UNSUPPORTED_NETWORK",
      );
    }
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "searchAssets",
      params: {
        owner: address,
        tokenType: "fungible",
        displayOptions: { showFungible: true, showNativeBalance: true },
        page: 1,
        limit: 100,
      },
    };
    const data = await fetchJson<HeliusSearchResponse>(this.rpcUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, {
      provider: "helius",
      networkId: "solana",
      endpoint: "das:searchAssets",
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      apiKey: this.apiKey,
      timeoutMs: 30_000,
    });

    if (data.error) {
      throw new ProviderError(
        `Helius error: ${data.error.message}`,
        "HELIUS_ERROR",
        undefined,
        false,
      );
    }

    const networkConfig = NETWORK_MAP.solana;
    const assets: RawAsset[] = [];
    for (const item of data.result?.items ?? []) {
      const metadata = item.content?.metadata ?? {};
      const tokenInfo = item.token_info ?? {};
      const symbol = metadata.symbol ?? tokenInfo.symbol ?? "UNKNOWN";
      const isNative = item.id === SOL_MINT || symbol.toUpperCase() === "SOL";
      const decimals =
        typeof metadata.decimals === "number"
          ? metadata.decimals
          : typeof tokenInfo.decimals === "number"
            ? tokenInfo.decimals
            : 9;
      let rawBalance = "0";
      if (item.balance) {
        try {
          rawBalance = BigInt(item.balance).toString();
        } catch {
          rawBalance = decimalToRaw(item.balance, decimals).toString();
        }
      }
      assets.push({
        type: isNative ? "native" : "token",
        tokenAddress: isNative ? null : item.id ?? null,
        symbol,
        name: metadata.name ?? tokenInfo.name ?? null,
        decimals,
        rawBalance,
        // DAS does not expose USD prices. Report unpriced rather than inventing one.
        usdPrice: null,
        priceUpdatedAt: null,
        provider: "helius",
      });
    }

    const raw: RawWallet = {
      network: "solana",
      address,
      nativeSymbol: networkConfig.nativeSymbol,
      isContract: null,
      contractLabel: null,
      assets,
      provider: "helius",
      providers: ["helius"],
      raw: { items: data.result?.items ?? [] },
    };
    return buildSnapshot(raw, { excludeSpam: ctx.excludeSpam ?? true });
  }

  async health(ctx?: RequestContext): Promise<HealthResult> {
    if (!this.apiKey) {
      return {
        ok: false,
        status: "missing",
        message:
          "HELIUS_API_KEY is not configured. Solana balance verification is prepared but disabled.",
      };
    }
    const started = Date.now();
    try {
      const data = await fetchJson<{ result?: string; error?: { message?: string } }>(
        this.rpcUrl(),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth", params: [] }),
        },
        {
          provider: "helius",
          networkId: "solana",
          endpoint: "rpc:getHealth",
          sessionId: ctx?.sessionId ?? null,
          signal: ctx?.signal,
          apiKey: this.apiKey,
          timeoutMs: 15_000,
          maxRetries: 1,
        },
      );
      if (data.error) {
        return { ok: false, status: "error", message: data.error.message ?? "Helius RPC error", latencyMs: Date.now() - started };
      }
      return {
        ok: true,
        status: "configured",
        message: `Helius reachable (${data.result}). Solana discovery remains disabled: no token-holder index configured.`,
        latencyMs: Date.now() - started,
        details: { discovery: "disabled", balance: "prepared (DAS searchAssets)" },
      };
    } catch (error) {
      return { ok: false, status: "error", message: describeError(error), latencyMs: Date.now() - started };
    }
  }
}

export const helius = new HeliusAdapter();
