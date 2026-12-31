import "server-only";

import type { NetworkId } from "@/lib/config";
import { describeError, fetchJson, ProviderError } from "./http";
import type { HealthResult, PricingAdapter, RequestContext, PriceQuote } from "./types";

const DIA_BASE = "https://api.diadata.org/v1";

/** DIA blockchain identifiers. BSC coverage is partial and checked live. */
const DIA_CHAINS: Record<NetworkId, string> = {
  ethereum: "Ethereum",
  bsc: "BinanceSmartChain",
  solana: "Solana",
  polygon: "Polygon",
  arbitrum: "Arbitrum",
  base: "Base",
  optimism: "Optimism",
  avalanche: "Avalanche",
  bitcoin: "Bitcoin",
  tron: "TRON",
};

const NATIVE_ADDRESS = "0x0000000000000000000000000000000000000000";
const MAX_PRICE_AGE_MS = 24 * 60 * 60 * 1000;

interface DiaQuotation {
  Symbol?: string;
  Name?: string;
  Address?: string;
  Blockchain?: string;
  Price?: number;
  PriceYesterday?: number;
  VolumeYesterdayUSD?: number;
  Time?: string;
  Source?: string;
  Signature?: string;
  errorcode?: number;
  errormessage?: string;
}

export function parseDiaQuotation(
  network: NetworkId,
  tokenAddress: string | null,
  data: DiaQuotation,
  now = Date.now(),
): PriceQuote | null {
  const price = data.Price;
  if (data.errorcode || typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  if (data.Blockchain && data.Blockchain !== DIA_CHAINS[network]) return null;
  if (data.Address && data.Address.toLowerCase() !== (tokenAddress ?? NATIVE_ADDRESS).toLowerCase()) return null;
  const priceAt = data.Time ? new Date(data.Time) : null;
  if (!priceAt || Number.isNaN(priceAt.getTime())) return null;
  if (priceAt.getTime() > now + 300000) return null;
  return {
    network,
    tokenAddress,
    usdPrice: String(price),
    provider: "dia",
    source: data.Source || "diadata.org",
    fetchedAt: priceAt.toISOString(),
    stale: now - priceAt.getTime() > MAX_PRICE_AGE_MS,
    volumeUsd: typeof data.VolumeYesterdayUSD === "number" ? data.VolumeYesterdayUSD : null,
  };
}

/**
 * DIA pricing adapter — primary candidate pricing source.
 *
 * No API key, no registration, no credit card. Prices are rejected when
 * missing, invalid or stale (> 24h). DIA documents a hosted REST API
 * deprecation; every request is health-checked and failures are surfaced.
 */
export class DiaAdapter implements PricingAdapter {
  readonly id = "dia" as const;

  supportsPricing(network: NetworkId): boolean {
    return network === "ethereum" || network === "bsc";
  }

  async getPrice(
    network: NetworkId,
    tokenAddress: string | null,
    ctx: RequestContext,
  ): Promise<PriceQuote | null> {
    if (!this.supportsPricing(network)) return null;
    const blockchain = DIA_CHAINS[network];
    const address = tokenAddress ?? NATIVE_ADDRESS;
    let data: DiaQuotation;
    try {
      data = await fetchJson<DiaQuotation>(
        `${DIA_BASE}/assetQuotation/${blockchain}/${address}`,
        {},
        {
          provider: "dia",
          networkId: network,
          endpoint: `assetQuotation:${blockchain}`,
          sessionId: ctx.sessionId,
          signal: ctx.signal,
          timeoutMs: 20_000,
          maxRetries: 1,
        },
      );
    } catch (error) {
      // 404 = asset not listed. Permanent: never retried, never treated as $0.
      if (error instanceof ProviderError && error.code === "NOT_FOUND") return null;
      throw error;
    }
    return parseDiaQuotation(network, tokenAddress, data);
  }

  async health(ctx?: RequestContext): Promise<HealthResult> {
    const started = Date.now();
    try {
      const quote = await this.getPrice("ethereum", null, ctx ?? {});
      if (!quote || quote.stale) {
        return {
          ok: false,
          status: "error",
          message: "DIA returned no valid native ETH price. The hosted API may be deprecated or unavailable.",
          latencyMs: Date.now() - started,
        };
      }
      return {
        ok: true,
        status: "configured",
        message: `DIA keyless pricing verified. ETH $${Number(quote.usdPrice).toFixed(2)} (${quote.source}).`,
        latencyMs: Date.now() - started,
        details: {
          apiKeyRequired: false,
          registrationRequired: false,
          deprecationNotice: "DIA documents a hosted REST API deprecation; monitor availability.",
          sample: quote,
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

export const dia = new DiaAdapter();
