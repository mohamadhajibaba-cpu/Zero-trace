import "server-only";

import {
  NETWORK_MAP,
  findKnownEntity,
  isEvmAddress,
  type NetworkId,
} from "@/lib/config";
import {
  cacheGet,
  cacheSet,
  describeError,
  fetchJson,
  ProviderError,
  ProviderPausedError,
} from "./http";
import type {
  HealthResult,
  HolderRecord,
  ProviderAdapter,
  RequestContext,
  TokenMeta,
  WalletSnapshot,
} from "./types";
import { buildSnapshot, type RawAsset, type RawWallet } from "./valuation";
import { pauseProvider } from "./limiter";

interface EthplorerPrice {
  rate?: number;
  ts?: number;
  volume24h?: number;
  currency?: string;
}

interface EthplorerTokenInfo {
  address?: string;
  symbol?: string;
  name?: string;
  decimals?: string | number;
  price?: EthplorerPrice | false;
  totalSupply?: string;
  holdersCount?: number;
}

interface EthplorerTokenBalance {
  tokenInfo?: EthplorerTokenInfo;
  balance?: number;
  rawBalance?: string;
}

interface EthplorerAddressInfo {
  address?: string;
  ETH?: {
    price?: EthplorerPrice | false;
    balance?: number;
    rawBalance?: string;
  };
  contractInfo?: Record<string, unknown>;
  tokenInfo?: EthplorerTokenInfo;
  tokens?: EthplorerTokenBalance[];
  countTxs?: number;
  error?: { code?: number; message?: string };
}

interface EthplorerHoldersResponse {
  holders?: Array<{
    address?: string;
    balance?: number;
    rawBalance?: string;
    share?: number;
  }>;
  error?: { code?: number; message?: string };
}

interface EthplorerTokenInfoResponse extends EthplorerTokenInfo {
  error?: { code?: number; message?: string };
}

function priceTimestamp(price: EthplorerPrice | false | undefined): number | null {
  if (!price || typeof price !== "object") return null;
  return typeof price.ts === "number" ? price.ts : null;
}

function volume(price: EthplorerPrice | false | undefined): number | null {
  return price && typeof price === "object" && typeof price.volume24h === "number" ? price.volume24h : null;
}

/**
 * Ethplorer returns prices as objects (`{ rate, diff, ts, ... }`) or `false`
 * when no price is available. Extract the numeric USD rate.
 */
function priceRate(price: EthplorerPrice | false | undefined): string | null {
  if (!price || typeof price !== "object") return null;
  const rate = price.rate;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return null;
  return String(rate);
}

export class EthplorerAdapter implements ProviderAdapter {
  readonly id = "ethplorer" as const;
  private apiKey: string | null = null;

  setKey(apiKey: string | null): void {
    this.apiKey = apiKey;
  }

  supportsDiscovery(): boolean {
    return Boolean(this.apiKey);
  }

  supportsBalances(network: NetworkId): boolean {
    return network === "ethereum" || network === "bsc";
  }

  private requireKey(): string {
    if (!this.apiKey) {
      throw new ProviderError(
        "ETHPLORER_API_KEY is not configured. Add an Ethplorer key on the Providers page to enable Ethereum and BNB Chain discovery.",
        "NOT_CONFIGURED",
      );
    }
    return this.apiKey;
  }

  private baseUrl(network: NetworkId): string {
    const base = NETWORK_MAP[network].ethplorerBaseUrl;
    if (!base) {
      throw new ProviderError(
        `Ethplorer does not support the ${network} network`,
        "UNSUPPORTED_NETWORK",
      );
    }
    return base;
  }

  private url(network: NetworkId, path: string, extra: Record<string, string> = {}): string {
    const params = new URLSearchParams({ apiKey: this.requireKey(), ...extra });
    return `${this.baseUrl(network)}${path}?${params.toString()}`;
  }

  async getHolders(
    network: NetworkId,
    tokenAddress: string,
    limit: number,
    ctx: RequestContext,
  ): Promise<HolderRecord[]> {
    // Documented maximum: 100 rows with freekey, 1000 with a personal key.
    limit = Math.min(limit, this.apiKey === "freekey" ? 100 : 1000);
    const cacheKey = `ethplorer:holders:${network}:${tokenAddress.toLowerCase()}:${limit}`;
    const cached = cacheGet<HolderRecord[]>(cacheKey);
    if (cached) return cached;

    const data = await fetchJson<EthplorerHoldersResponse>(
      this.url(network, `/getTopTokenHolders/${tokenAddress}`, { limit: String(limit) }),
      {},
      {
        provider: "ethplorer",
        networkId: network,
        endpoint: `getTopTokenHolders:${tokenAddress}`,
        sessionId: ctx.sessionId,
        signal: ctx.signal,
        apiKey: this.apiKey,
      },
    );

    if (data.error) {
      if (data.error.code === 429 || /limit|rate/i.test(data.error.message ?? "")) {
        const until = await pauseProvider("ethplorer", 3600, "Provider returned quota error in JSON");
        throw new ProviderPausedError("Ethplorer quota exhausted", until);
      }
      throw new ProviderError(
        `Ethplorer error ${data.error.code}: ${data.error.message}`,
        "ETHPLORER_ERROR",
        data.error.code === 1 ? 401 : undefined,
        false,
      );
    }
    if (!Array.isArray(data.holders)) {
      throw new ProviderError(
        "Ethplorer returned an unexpected getTopTokenHolders payload",
        "INVALID_RESPONSE",
      );
    }

    const holders: HolderRecord[] = data.holders
      .filter((holder) => holder.address && isEvmAddress(holder.address))
      .map((holder) => ({
        address: holder.address as string,
        rawBalance: holder.rawBalance ?? String(holder.balance ?? 0),
        balance: Number(holder.balance ?? 0),
        share: typeof holder.share === "number" ? holder.share : null,
      }));

    cacheSet(cacheKey, holders, 5 * 60_000);
    return holders;
  }

  async getWallet(
    network: NetworkId,
    address: string,
    ctx: RequestContext,
  ): Promise<WalletSnapshot> {
    const cacheKey = `ethplorer:wallet:${network}:${address.toLowerCase()}`;
    const cached = cacheGet<WalletSnapshot>(cacheKey);
    if (cached) return cached;

    const data = await fetchJson<EthplorerAddressInfo>(
      this.url(network, `/getAddressInfo/${address}`),
      {},
      {
        provider: "ethplorer",
        networkId: network,
        endpoint: `getAddressInfo:${address}`,
        sessionId: ctx.sessionId,
        signal: ctx.signal,
        apiKey: this.apiKey,
      },
    );

    if (data.error) {
      if (data.error.code === 429 || /limit|rate/i.test(data.error.message ?? "")) {
        const until = await pauseProvider("ethplorer", 3600, "Provider returned quota error in JSON");
        throw new ProviderPausedError("Ethplorer quota exhausted", until);
      }
      throw new ProviderError(
        `Ethplorer error ${data.error.code}: ${data.error.message}`,
        "ETHPLORER_ERROR",
        data.error.code === 1 ? 401 : undefined,
        false,
      );
    }

    if (!data.ETH || !/^\d+$/.test(data.ETH.rawBalance ?? "")) throw new ProviderError("Ethplorer returned no native balance", "INVALID_RESPONSE");
    const networkConfig = NETWORK_MAP[network];
    const assets: RawAsset[] = [];

    assets.push({
      type: "native",
      tokenAddress: null,
      symbol: networkConfig.nativeSymbol,
      name: networkConfig.name,
      decimals: networkConfig.nativeDecimals,
      rawBalance: data.ETH?.rawBalance ?? "0",
      usdPrice: priceRate(data.ETH?.price),
      priceVolume24h: volume(data.ETH?.price),
      priceUpdatedAt: priceTimestamp(data.ETH?.price),
      provider: "ethplorer",
    });

    for (const token of data.tokens ?? []) {
      const info = token.tokenInfo;
      if (!info || !/^\d+$/.test(token.rawBalance ?? "")) continue;
      if (info.decimals !== undefined && (!Number.isInteger(Number(info.decimals)) || Number(info.decimals) < 0 || Number(info.decimals) > 36)) continue;
      assets.push({
        type: "token",
        tokenAddress: info.address ?? null,
        symbol: info.symbol ?? "UNKNOWN",
        name: info.name ?? null,
        decimals: Number(info.decimals ?? 18),
        rawBalance: token.rawBalance ?? "0",
        usdPrice: priceRate(info.price),
        priceVolume24h: volume(info.price),
        priceUpdatedAt: priceTimestamp(info.price),
        provider: "ethplorer",
      });
    }

    const entity = findKnownEntity(network, address);
    const isContract =
      Object.keys(data.contractInfo ?? {}).length > 0 || Boolean(data.tokenInfo);

    const raw: RawWallet = {
      network,
      address,
      nativeSymbol: networkConfig.nativeSymbol,
      isContract,
      contractLabel: entity?.label ?? null,
      assets,
      provider: "ethplorer",
      providers: ["ethplorer"],
      // getAddressInfo returns at most 100 tokens with the shared freekey.
      truncated: this.apiKey === "freekey" && (data.tokens?.length ?? 0) >= 100,
      raw: data,
    };

    const snapshot = buildSnapshot(raw, { excludeSpam: ctx.excludeSpam ?? true });
    cacheSet(cacheKey, snapshot, 2 * 60_000);
    return snapshot;
  }

  async getTokenInfo(
    network: NetworkId,
    tokenAddress: string,
    ctx: RequestContext,
  ): Promise<TokenMeta | null> {
    const data = await fetchJson<EthplorerTokenInfoResponse>(
      this.url(network, `/getTokenInfo/${tokenAddress}`),
      {},
      {
        provider: "ethplorer",
        networkId: network,
        endpoint: `getTokenInfo:${tokenAddress}`,
        sessionId: ctx.sessionId,
        signal: ctx.signal,
        apiKey: this.apiKey,
      },
    );
    if (data.error) {
      if (data.error.code === 429 || /limit|rate/i.test(data.error.message ?? "")) {
        const until = await pauseProvider("ethplorer", 3600, "Provider returned quota error in JSON");
        throw new ProviderPausedError("Ethplorer quota exhausted", until);
      }
      return null;
    }
    return {
      address: data.address ?? tokenAddress,
      symbol: data.symbol ?? "UNKNOWN",
      name: data.name ?? "",
      decimals: Number(data.decimals ?? 18),
      usdPrice: priceRate(data.price),
      priceUpdatedAt: priceTimestamp(data.price),
      provider: "ethplorer",
    };
  }

  async health(ctx?: RequestContext): Promise<HealthResult> {
    if (!this.apiKey) {
      return {
        ok: false,
        status: "missing",
        message:
          "ETHPLORER_API_KEY is not configured. Add a key to enable Ethereum and BNB Chain holder discovery.",
      };
    }
    const started = Date.now();
    try {
      const data = await fetchJson<{ blockNumber?: number; lastBlock?: number; error?: { message?: string } }>(
        this.url("ethereum", "/getLastBlock"),
        {},
        {
          provider: "ethplorer",
          networkId: "ethereum",
          endpoint: "getLastBlock",
          sessionId: ctx?.sessionId ?? null,
          signal: ctx?.signal,
          apiKey: this.apiKey,
          timeoutMs: 15_000,
          maxRetries: 1,
        },
      );
      if (data.error) {
        return {
          ok: false,
          status: "error",
          message: `Ethplorer error: ${data.error.message}`,
          latencyMs: Date.now() - started,
        };
      }
      return {
        ok: true,
        status: "configured",
        message: `Ethplorer reachable. Latest Ethereum block ${data.blockNumber ?? data.lastBlock ?? "unknown"}.`,
        latencyMs: Date.now() - started,
        details: {
          keyType: this.apiKey === "freekey" ? "freekey (shared, rate-limited)" : "personal key",
          baseUrl: this.baseUrl("ethereum"),
          bnbBaseUrl: this.baseUrl("bsc"),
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

export const ethplorer = new EthplorerAdapter();
