import "server-only";

import { NETWORK_MAP, type NetworkId } from "@/lib/config";
import { describeError, fetchJson, ProviderError } from "./http";
import type {
  HealthResult,
  HolderRecord,
  ProviderAdapter,
  RequestContext,
  WalletSnapshot,
} from "./types";
import { buildSnapshot, type RawAsset, type RawWallet } from "./valuation";

const ETHERSCAN_BASE = "https://api.etherscan.io/v2/api";

interface EtherscanResponse {
  status?: string;
  message?: string;
  result?: unknown;
}

interface EtherscanToken {
  TokenAddress?: string;
  TokenName?: string;
  TokenSymbol?: string;
  TokenDecimal?: string;
  TokenBalance?: string;
  TokenPriceUSD?: string;
}

function isEvmAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

/**
 * Optional Etherscan V2 balance verifier.
 *
 * Free API keys require an account but no credit card. Etherscan is never
 * required by the scanner and is only enabled when a key is explicitly
 * configured. No paid plan is ever requested or assumed.
 */
export class EtherscanAdapter implements ProviderAdapter {
  readonly id = "etherscan" as const;
  private apiKey: string | null = null;

  setKey(apiKey: string | null): void {
    this.apiKey = apiKey;
  }

  supportsDiscovery(): boolean {
    return false;
  }

  supportsBalances(network: NetworkId): boolean {
    return Boolean(this.apiKey) && network === "ethereum";
  }

  private async call<T>(
    network: NetworkId,
    module: string,
    action: string,
    extra: Record<string, string>,
    ctx: RequestContext,
  ): Promise<T> {
    if (!this.apiKey) {
      throw new ProviderError(
        "ETHERSCAN_API_KEY is not configured. Etherscan is optional and never required.",
        "NOT_CONFIGURED",
      );
    }
    const chainId = NETWORK_MAP[network].chainId;
    if (!chainId) throw new ProviderError(`Etherscan does not index ${network}`, "UNSUPPORTED_NETWORK");
    const query = new URLSearchParams({
      chainid: String(chainId),
      module,
      action,
      apikey: this.apiKey,
      ...extra,
    });
    const data = await fetchJson<EtherscanResponse>(`${ETHERSCAN_BASE}?${query.toString()}`, {}, {
      provider: "etherscan",
      networkId: network,
      endpoint: `etherscan:${module}.${action}`,
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      apiKey: this.apiKey,
      timeoutMs: 30_000,
    });
    if (data.status === "0") {
      throw new ProviderError(
        `Etherscan: ${data.message || "request failed"}`,
        "ETHERSCAN_ERROR",
        undefined,
        false,
      );
    }
    return data.result as T;
  }

  async getHolders(): Promise<HolderRecord[]> {
    throw new ProviderError(
      "Etherscan does not provide free token-holder discovery. Use Ethplorer or Routescan.",
      "DISCOVERY_UNSUPPORTED",
    );
  }

  async getWallet(
    network: NetworkId,
    address: string,
    ctx: RequestContext,
  ): Promise<WalletSnapshot> {
    const networkConfig = NETWORK_MAP[network];
    const assets: RawAsset[] = [];

    const native = await this.call<{ balance?: string }>(
      network,
      "account",
      "balance",
      { address, tag: "latest" },
      ctx,
    );
    assets.push({
      type: "native",
      tokenAddress: null,
      symbol: networkConfig.nativeSymbol,
      name: networkConfig.name,
      decimals: networkConfig.nativeDecimals,
      rawBalance: native?.balance ?? "0",
      usdPrice: null,
      priceUpdatedAt: null,
      provider: "etherscan",
    });

    const tokens = await this.call<EtherscanToken[]>(
      network,
      "account",
      "tokenlist",
      { address, page: "1", offset: "100" },
      ctx,
    );
    if (Array.isArray(tokens)) {
      for (const token of tokens) {
        if (!token.TokenAddress || !isEvmAddress(token.TokenAddress)) continue;
        const price = token.TokenPriceUSD ? Number(token.TokenPriceUSD) : null;
        assets.push({
          type: "token",
          tokenAddress: token.TokenAddress,
          symbol: token.TokenSymbol ?? "UNKNOWN",
          name: token.TokenName ?? null,
          decimals: Number(token.TokenDecimal ?? 18) || 18,
          rawBalance: token.TokenBalance ?? "0",
          usdPrice: price !== null && Number.isFinite(price) && price > 0 ? String(price) : null,
          priceUpdatedAt: null,
          provider: "etherscan",
        });
      }
    }

    const raw: RawWallet = {
      network,
      address,
      nativeSymbol: networkConfig.nativeSymbol,
      isContract: null,
      contractLabel: null,
      assets,
      provider: "etherscan",
      providers: ["etherscan"],
      truncated: Array.isArray(tokens) && tokens.length >= 100,
      raw: null,
    };
    return buildSnapshot(raw, { excludeSpam: ctx.excludeSpam ?? true });
  }

  async health(ctx?: RequestContext): Promise<HealthResult> {
    const started = Date.now();
    if (!this.apiKey) {
      return {
        ok: false,
        status: "missing",
        message:
          "ETHERSCAN_API_KEY is not configured. Etherscan is optional and never required by the scanner.",
      };
    }
    try {
      const query = new URLSearchParams({
        chainid: "1",
        module: "stats",
        action: "ethprice",
        apikey: this.apiKey,
      });
      const data = await fetchJson<EtherscanResponse>(`${ETHERSCAN_BASE}?${query.toString()}`, {}, {
        provider: "etherscan",
        networkId: "ethereum",
        endpoint: "health:ethprice",
        sessionId: ctx?.sessionId ?? null,
        signal: ctx?.signal,
        apiKey: this.apiKey,
        timeoutMs: 15_000,
        maxRetries: 1,
      });
      const ok = data.status === "1";
      return {
        ok,
        status: ok ? "configured" : "error",
        message: ok
          ? "Etherscan free API key verified. Optional balance verification enabled."
          : `Etherscan rejected the key: ${data.message || "unauthorized"}`,
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      return { ok: false, status: "error", message: describeError(error), latencyMs: Date.now() - started };
    }
  }
}

export const etherscan = new EtherscanAdapter();
