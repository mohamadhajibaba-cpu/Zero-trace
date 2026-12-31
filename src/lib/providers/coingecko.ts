import "server-only";

import type { NetworkId } from "@/lib/config";
import { describeError, fetchJson, ProviderError } from "./http";
import type { HealthResult, PricingAdapter, RequestContext, PriceQuote } from "./types";

const COINGECKO_BASE = "https://api.coingecko.com/api/v3";

const COINGECKO_IDS: Record<NetworkId, string> = {
  ethereum: "ethereum",
  bsc: "binancecoin",
  solana: "solana",
  polygon: "matic-network",
  arbitrum: "arbitrum",
  base: "base",
  optimism: "optimism",
  avalanche: "avalanche-2",
  bitcoin: "bitcoin",
  tron: "tron",
};

const COINGECKO_PLATFORMS: Record<NetworkId, string> = {
  ethereum: "ethereum",
  bsc: "binance-smart-chain",
  solana: "solana",
  polygon: "polygon-pos",
  arbitrum: "arbitrum-one",
  base: "base",
  optimism: "optimism",
  avalanche: "avalanche",
  bitcoin: "bitcoin",
  tron: "tron",
};

interface CoinGeckoTokenPriceResponse {
  [address: string]: { usd?: number; last_updated_at?: number } | undefined;
}

interface CoinGeckoSimplePriceResponse {
  [id: string]: { usd?: number; last_updated_at?: number } | undefined;
}

/**
 * CoinGecko pricing adapter — optional independent cross-check.
 *
 * Keyless public endpoints work but are heavily throttled (HTTP 429). A free
 * Demo key (account, no credit card) raises the limit to 100 req/min and
 * 10,000 credits/month. Attribution required; no commercial redistribution
 * rights are assumed.
 */
export class CoinGeckoAdapter implements PricingAdapter {
  readonly id = "coingecko" as const;
  private apiKey: string | null = null;

  setKey(apiKey: string | null): void {
    this.apiKey = apiKey;
  }

  supportsPricing(network: NetworkId): boolean {
    return network === "ethereum" || network === "bsc";
  }

  private headers(): Record<string, string> {
    return this.apiKey ? { "x-cg-demo-api-key": this.apiKey } : {};
  }

  async getPrice(
    network: NetworkId,
    tokenAddress: string | null,
    ctx: RequestContext,
  ): Promise<PriceQuote | null> {
    if (!this.supportsPricing(network)) return null;
    const id = COINGECKO_IDS[network];
    const platform = COINGECKO_PLATFORMS[network];
    const address = tokenAddress?.toLowerCase() ?? null;
    const query = new URLSearchParams({ vs_currencies: "usd", include_last_updated_at: "true" });
    query.set(address ? "contract_addresses" : "ids", address ?? id);
    const path = address ? `simple/token_price/${platform}` : "simple/price";
    let data: CoinGeckoTokenPriceResponse & CoinGeckoSimplePriceResponse;
    try {
      data = await fetchJson(`${COINGECKO_BASE}/${path}?${query}`, { headers: this.headers() }, {
        provider: "coingecko",
        networkId: network,
        endpoint: address ? "simple/token_price" : "simple/price",
        sessionId: ctx.sessionId,
        signal: ctx.signal,
        apiKey: this.apiKey,
        timeoutMs: 20_000,
        maxRetries: 0,
      });
    } catch (error) {
      if (error instanceof ProviderError && (error.code === "NOT_FOUND" || error.code === "HTTP_ERROR")) return null;
      throw error;
    }
    const entry = data[address ?? id];
    const usd = entry?.usd;
    if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0 || !entry?.last_updated_at) return null;
    const priceAt = entry.last_updated_at * 1000;
    if (priceAt > Date.now() + 300000) return null;
    return {
      network,
      tokenAddress,
      usdPrice: String(usd),
      provider: "coingecko",
      source: "coingecko.com",
      fetchedAt: new Date(priceAt).toISOString(),
      stale: Date.now() - priceAt > 24 * 3_600_000,
      volumeUsd: null,
    };
  }

  async health(ctx?: RequestContext): Promise<HealthResult> {
    const started = Date.now();
    try {
      const quote = await this.getPrice("ethereum", null, ctx ?? {});
      if (!quote) {
        return {
          ok: false,
          status: "degraded",
          message:
            "CoinGecko keyless endpoint returned no price (throttled or unavailable). A free Demo key is optional.",
          latencyMs: Date.now() - started,
        };
      }
      return {
        ok: true,
        status: "configured",
        message: `CoinGecko keyless pricing verified. ETH $${Number(quote.usdPrice).toFixed(2)}. Keyless tier is throttled; Demo key optional.`,
        latencyMs: Date.now() - started,
        details: {
          demoKeyConfigured: Boolean(this.apiKey),
          attribution: "Data provided by CoinGecko. Attribution required; no commercial redistribution rights assumed.",
        },
      };
    } catch (error) {
      return {
        ok: false,
        status: "error",
        message: describeError(error),
        latencyMs: Date.now() - started,
      };
    }
  }
}

export const coingecko = new CoinGeckoAdapter();
