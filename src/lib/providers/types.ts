import type { NetworkId, ProviderId } from "@/lib/config";

export interface RequestContext {
  sessionId?: number | null;
  signal?: AbortSignal;
  excludeSpam?: boolean;
}

export interface HolderRecord {
  address: string;
  rawBalance: string;
  balance: number;
  share: number | null;
  /** Every provider that returned this holder. */
  providers?: ProviderId[];
  /** How the candidate was discovered. */
  method?: "token-holders" | "transfer-derived";
}

export interface TokenMeta {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  usdPrice: string | null;
  priceUpdatedAt: number | null;
  provider: ProviderId;
}

export interface AssetBalance {
  type: "native" | "token";
  tokenAddress: string | null;
  symbol: string;
  name: string | null;
  decimals: number;
  rawBalance: string;
  quantity: string;
  usdPrice: string | null;
  usdValueMicro: bigint;
  priced: boolean;
  spam: boolean;
  excluded: boolean;
  exclusionReason: string | null;
  provider: ProviderId;
  priceUpdatedAt: number | null;
  priceProvider?: ProviderId | null;
  priceSource?: string | null;
  priceFetchedAt?: string | null;
  priceVolume24h?: number | null;
  indicativeUsdMicro?: bigint;
  verification?: "verified" | "stale" | "unlisted" | "deferred" | "suspicious" | "dust";
  /** "explorer" = a real but undated feed; "dated"/"cross-checked" carry a timestamp. */
  priceConfidence?: "dated" | "cross-checked" | "explorer" | "none";
}

export interface WalletSnapshot {
  network: NetworkId;
  address: string;
  nativeSymbol: string;
  nativeQuantity: string;
  nativeUsdMicro: bigint;
  assets: AssetBalance[];
  totalUsdMicro: bigint;
  grossUsdMicro: bigint;
  pricedUsdMicro: bigint;
  pricedCount: number;
  unpricedCount: number;
  excludedCount: number;
  pricedValuePercent: number;
  pricedAssetPercent: number;
  provider: ProviderId;
  providers: ProviderId[];
  fetchedAt: string;
  isContract: boolean | null;
  contractLabel: string | null;
  raw: unknown;
  /** True when the provider did not return the complete token list. */
  truncated?: boolean;
  unverifiedUsdMicro?: bigint;
}

export interface HealthResult {
  ok: boolean;
  status: "configured" | "missing" | "error" | "not-activated" | "degraded";
  message: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
}

export interface ProviderAdapter {
  id: ProviderId;
  supportsDiscovery(): boolean;
  supportsBalances(network: NetworkId): boolean;
  getHolders(
    network: NetworkId,
    tokenAddress: string,
    limit: number,
    ctx: RequestContext,
  ): Promise<HolderRecord[]>;
  getWallet(network: NetworkId, address: string, ctx: RequestContext): Promise<WalletSnapshot>;
  getWallets?(
    network: NetworkId,
    addresses: string[],
    ctx: RequestContext,
  ): Promise<WalletSnapshot[]>;
  getTokenInfo?(
    network: NetworkId,
    tokenAddress: string,
    ctx: RequestContext,
  ): Promise<TokenMeta | null>;
  health(ctx?: RequestContext): Promise<HealthResult>;
}

/** A verified USD price for a native asset or token contract. */
export interface PriceQuote {
  network: NetworkId;
  tokenAddress: string | null;
  usdPrice: string;
  provider: ProviderId;
  source: string;
  fetchedAt: string;
  stale: boolean;
  volumeUsd?: number | null;
}

/** Independent pricing adapter (DIA, CoinGecko, provider price feeds). */
export interface PricingAdapter {
  id: ProviderId;
  supportsPricing(network: NetworkId): boolean;
  getPrice(
    network: NetworkId,
    tokenAddress: string | null,
    ctx: RequestContext,
  ): Promise<PriceQuote | null>;
  health(ctx?: RequestContext): Promise<HealthResult>;
}
