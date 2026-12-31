import "server-only";

import { NETWORK_MAP, type NetworkId } from "@/lib/config";
import {
  cacheGet,
  cacheSet,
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

const BLOCKSCOUT_BASE = "https://api.blockscout.com";

interface BlockscoutResponse {
  status?: string;
  message?: string;
  result?: unknown;
  error?: string;
}

interface BlockscoutHolder {
  address?: string;
  value?: string;
}

interface BlockscoutToken {
  TokenAddress?: string;
  TokenName?: string;
  TokenSymbol?: string;
  TokenDecimal?: string;
  TokenBalance?: string;
  TokenPriceUSD?: string;
  address_hash?: string;
  symbol?: string;
  name?: string;
  decimals?: string;
  value?: string;
  exchange_rate?: string;
  token?: {
    address_hash?: string;
    symbol?: string;
    name?: string;
    decimals?: string;
    exchange_rate?: string;
  };
}

function isEvmAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

/**
 * Blockscout adapter.
 *
 * Keyless access to api.blockscout.com returns HTTP 402 ("Proceed with API key
 * or make a X402 payment to continue") and public instances are Cloudflare
 * protected. Discovery and balances therefore stay disabled until a free API
 * key is configured. No keyless result is ever fabricated.
 */
export class BlockscoutAdapter implements ProviderAdapter {
  readonly id = "blockscout" as const;
  private apiKey: string | null = null;

  setKey(apiKey: string | null): void {
    this.apiKey = apiKey;
  }

  supportsDiscovery(): boolean {
    return Boolean(this.apiKey);
  }

  supportsBalances(network: NetworkId): boolean {
    return Boolean(this.apiKey) && NETWORK_MAP[network].chainId !== undefined;
  }

  private base(network: NetworkId): string {
    const chainId = NETWORK_MAP[network].chainId;
    if (!chainId) {
      throw new ProviderError(`Blockscout does not index ${network}`, "UNSUPPORTED_NETWORK");
    }
    return `${BLOCKSCOUT_BASE}/v2/api?chain_id=${chainId}`;
  }

  private params(extra: Record<string, string> = {}): Record<string, string> {
    return { ...(this.apiKey ? { apikey: this.apiKey } : {}), ...extra };
  }

  private async call<T>(
    network: NetworkId,
    module: string,
    action: string,
    extra: Record<string, string>,
    ctx: RequestContext,
  ): Promise<T> {
    const query = new URLSearchParams(this.params({ module, action, ...extra }));
    const data = await fetchJson<BlockscoutResponse>(`${this.base(network)}&${query.toString()}`, {}, {
      provider: "blockscout",
      networkId: network,
      endpoint: `blockscout:${module}.${action}`,
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      apiKey: this.apiKey,
      timeoutMs: 30_000,
    });
    if (data.error) {
      throw new ProviderError(`Blockscout: ${data.error}`, "BLOCKSCOUT_ERROR", undefined, false);
    }
    if (data.status === "0") {
      throw new ProviderError(
        `Blockscout: ${data.message || "request failed"}`,
        "BLOCKSCOUT_ERROR",
        undefined,
        false,
      );
    }
    return data.result as T;
  }

  async getHolders(
    network: NetworkId,
    tokenAddress: string,
    limit: number,
    ctx: RequestContext,
  ): Promise<HolderRecord[]> {
    if (!this.apiKey) {
      throw new ProviderError(
        "Blockscout requires a free API key. Keyless access returns HTTP 402.",
        "NOT_CONFIGURED",
      );
    }
    const cacheKey = `blockscout:holders:${network}:${tokenAddress.toLowerCase()}:${limit}`;
    const cached = cacheGet<HolderRecord[]>(cacheKey);
    if (cached) return cached;

    const result = await this.call<BlockscoutHolder[]>(
      network,
      "token",
      "getTokenHolders",
      { contractaddress: tokenAddress, offset: String(Math.min(100, limit)), page: "1" },
      ctx,
    );
    const holders: HolderRecord[] = Array.isArray(result)
      ? result
          .filter((holder) => holder.address && isEvmAddress(holder.address))
          .map((holder) => ({
            address: holder.address as string,
            rawBalance: holder.value ?? "0",
            balance: Number(holder.value ?? 0),
            share: null,
          }))
          .slice(0, limit)
      : [];
    cacheSet(cacheKey, holders, 5 * 60_000);
    return holders;
  }

  async getWallet(
    network: NetworkId,
    address: string,
    ctx: RequestContext,
  ): Promise<WalletSnapshot> {
    if (!this.apiKey) {
      throw new ProviderError(
        "Blockscout requires a free API key. Keyless access returns HTTP 402.",
        "NOT_CONFIGURED",
      );
    }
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
      provider: "blockscout",
    });

    const tokens = await this.call<BlockscoutToken[]>(
      network,
      "account",
      "tokenlist",
      { address, page: "1", offset: "100" },
      ctx,
    );
    if (Array.isArray(tokens)) {
      for (const token of tokens) {
        const tokenAddress = token.TokenAddress ?? token.address_hash ?? token.token?.address_hash;
        if (!tokenAddress || !isEvmAddress(tokenAddress)) continue;
        const decimals = Number(
          token.TokenDecimal ?? token.decimals ?? token.token?.decimals ?? 18,
        );
        const price = token.TokenPriceUSD ?? token.exchange_rate ?? token.token?.exchange_rate;
        const numericPrice = price ? Number(price) : null;
        assets.push({
          type: "token",
          tokenAddress,
          symbol: token.TokenSymbol ?? token.symbol ?? token.token?.symbol ?? "UNKNOWN",
          name: token.TokenName ?? token.name ?? token.token?.name ?? null,
          decimals: Number.isFinite(decimals) ? decimals : 18,
          rawBalance: token.TokenBalance ?? token.value ?? "0",
          usdPrice:
            numericPrice !== null && Number.isFinite(numericPrice) && numericPrice > 0
              ? String(numericPrice)
              : null,
          priceUpdatedAt: null,
          provider: "blockscout",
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
      provider: "blockscout",
      providers: ["blockscout"],
      truncated: Array.isArray(tokens) && tokens.length >= 100,
      raw: null,
    };
    return buildSnapshot(raw, { excludeSpam: ctx.excludeSpam ?? true });
  }

  async health(ctx?: RequestContext): Promise<HealthResult> {
    const started = Date.now();
    if (!this.apiKey) {
      // Probe keyless availability once so the UI can report the real status.
      try {
        const query = new URLSearchParams({
          chain_id: "1",
          module: "account",
          action: "balance",
          address: "0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe",
          tag: "latest",
        });
        const data = await fetchJson<BlockscoutResponse>(
          `${BLOCKSCOUT_BASE}/v2/api?${query.toString()}`,
          {},
          {
            provider: "blockscout",
            networkId: "ethereum",
            endpoint: "health:keyless",
            sessionId: ctx?.sessionId ?? null,
            signal: ctx?.signal,
            timeoutMs: 15_000,
            maxRetries: 0,
          },
        );
        return {
          ok: false,
          status: "missing",
          message:
            "BLOCKSCOUT_API_KEY is not configured. Keyless access is blocked; a free API key is required.",
          details: { keylessResponse: data },
        };
      } catch (error) {
        return {
          ok: false,
          status: "missing",
          message: `BLOCKSCOUT_API_KEY is not configured. Keyless probe failed: ${describeError(error)}`,
          latencyMs: Date.now() - started,
        };
      }
    }
    try {
      const query = new URLSearchParams({
        chain_id: "1",
        module: "account",
        action: "balance",
        address: "0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe",
        tag: "latest",
        apikey: this.apiKey,
      });
      const data = await fetchJson<BlockscoutResponse>(
        `${BLOCKSCOUT_BASE}/v2/api?${query.toString()}`,
        {},
        {
          provider: "blockscout",
          networkId: "ethereum",
          endpoint: "health:balance",
          sessionId: ctx?.sessionId ?? null,
          signal: ctx?.signal,
          apiKey: this.apiKey,
          timeoutMs: 15_000,
          maxRetries: 1,
        },
      );
      const ok = data.status === "1";
      return {
        ok,
        status: ok ? "configured" : "error",
        message: ok
          ? "Blockscout free API key verified. Holder discovery and balance verification enabled."
          : `Blockscout rejected the API key: ${data.message || data.error || "unauthorized"}`,
        latencyMs: Date.now() - started,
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

export const blockscout = new BlockscoutAdapter();
