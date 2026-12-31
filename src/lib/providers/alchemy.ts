import "server-only";

import { NETWORK_MAP, findKnownEntity, type NetworkId } from "@/lib/config";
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

const ALCHEMY_BASE = "https://api.g.alchemy.com/data/v1";
const MAX_ADDRESSES_PER_REQUEST = 2;
const MAX_PAGES = 6;

interface AlchemyTokenPrice {
  currency?: string;
  value?: string | number;
  lastUpdatedAt?: number;
}

interface AlchemyToken {
  network?: string;
  address?: string;
  tokenAddress?: string | null;
  tokenBalance?: string | null;
  tokenMetadata?: {
    decimals?: number | null;
    name?: string | null;
    symbol?: string | null;
    logo?: string | null;
  };
  tokenPrices?: AlchemyTokenPrice[];
  isSpam?: boolean;
  spamClassifications?: string[];
  error?: { message?: string };
}

interface AlchemyPortfolioResponse {
  data?: {
    tokens?: AlchemyToken[];
    pageKey?: string | null;
  };
  error?: {
    message?: string;
    partialErrors?: Array<{ network?: string; message?: string }>;
  };
}

interface AlchemyRpcResponse {
  jsonrpc?: string;
  id?: number;
  result?: string;
  error?: { code?: number; message?: string };
}

function hexToRaw(value: string | null | undefined): string {
  if (!value) return "0";
  try {
    return BigInt(value).toString();
  } catch {
    return "0";
  }
}

function usdPrice(token: AlchemyToken): { price: string | null; updatedAt: number | null } {
  const entry = (token.tokenPrices ?? []).find(
    (price) => (price.currency || "").toLowerCase() === "usd",
  );
  if (!entry || entry.value === null || entry.value === undefined) {
    return { price: null, updatedAt: null };
  }
  const value = String(entry.value);
  if (!Number.isFinite(Number(value)) || Number(value) <= 0) {
    return { price: null, updatedAt: null };
  }
  return {
    price: value,
    updatedAt: typeof entry.lastUpdatedAt === "number" ? entry.lastUpdatedAt : null,
  };
}

export class AlchemyAdapter implements ProviderAdapter {
  readonly id = "alchemy" as const;
  private apiKey: string | null = null;

  setKey(apiKey: string | null): void {
    this.apiKey = apiKey;
  }

  supportsDiscovery(): boolean {
    return false;
  }

  supportsBalances(network: NetworkId): boolean {
    return Boolean(NETWORK_MAP[network].alchemyNetwork);
  }

  private requireKey(): string {
    if (!this.apiKey) {
      throw new ProviderError(
        "ALCHEMY_API_KEY is not configured. Add an Alchemy key on the Providers page to enable portfolio verification.",
        "NOT_CONFIGURED",
      );
    }
    return this.apiKey;
  }

  private alchemyNetwork(network: NetworkId): string {
    const slug = NETWORK_MAP[network].alchemyNetwork;
    if (!slug) {
      throw new ProviderError(
        `Alchemy does not support the ${network} network`,
        "UNSUPPORTED_NETWORK",
      );
    }
    return slug;
  }

  private portfolioUrl(): string {
    return `${ALCHEMY_BASE}/${this.requireKey()}/assets/tokens/by-address`;
  }

  private async fetchPage(
    network: NetworkId,
    addresses: string[],
    pageKey: string | null,
    ctx: RequestContext,
  ): Promise<AlchemyPortfolioResponse> {
    const slug = this.alchemyNetwork(network);
    const body = {
      addresses: addresses.map((address) => ({ address, networks: [slug] })),
      withMetadata: true,
      withPrices: true,
      includeNativeTokens: true,
      includeErc20Tokens: true,
      ...(pageKey ? { pageKey } : {}),
    };
    return fetchJson<AlchemyPortfolioResponse>(this.portfolioUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, {
      provider: "alchemy",
      networkId: network,
      endpoint: `portfolio:tokens/by-address:${slug}`,
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      apiKey: this.apiKey,
      timeoutMs: 30_000,
    });
  }

  async getWallets(
    network: NetworkId,
    addresses: string[],
    ctx: RequestContext,
  ): Promise<WalletSnapshot[]> {
    this.requireKey();
    const snapshots = new Map<string, WalletSnapshot>();
    const pending = addresses.filter((address) => !snapshots.has(address));

    for (let offset = 0; offset < pending.length; offset += MAX_ADDRESSES_PER_REQUEST) {
      const batch = pending.slice(offset, offset + MAX_ADDRESSES_PER_REQUEST);
      const tokensByAddress = new Map<string, AlchemyToken[]>();
      let pageKey: string | null = null;

      for (let page = 0; page < MAX_PAGES; page += 1) {
        const response = await this.fetchPage(network, batch, pageKey, ctx);
        const tokens = response.data?.tokens ?? [];
        for (const token of tokens) {
          const owner = (token.address || "").toLowerCase();
          if (!owner) continue;
          const list = tokensByAddress.get(owner) ?? [];
          list.push(token);
          tokensByAddress.set(owner, list);
        }
        pageKey = response.data?.pageKey ?? null;
        if (!pageKey) break;
      }

      for (const address of batch) {
        const tokens = tokensByAddress.get(address.toLowerCase()) ?? [];
        const raw = this.toRawWallet(network, address, tokens);
        const snapshot = buildSnapshot(raw, { excludeSpam: ctx.excludeSpam ?? true });
        snapshots.set(address, snapshot);
        cacheSet(`alchemy:wallet:${network}:${address.toLowerCase()}`, snapshot, 2 * 60_000);
      }
    }

    return addresses.map((address) => snapshots.get(address)).filter((value): value is WalletSnapshot => Boolean(value));
  }

  private toRawWallet(network: NetworkId, address: string, tokens: AlchemyToken[]): RawWallet {
    const networkConfig = NETWORK_MAP[network];
    const assets: RawAsset[] = [];

    for (const token of tokens) {
      const isNative = token.tokenAddress === null || token.tokenAddress === undefined;
      const metadata = token.tokenMetadata ?? {};
      const { price, updatedAt } = usdPrice(token);
      const spam =
        token.isSpam === true ||
        (token.spamClassifications ?? []).some((classification) =>
          ["SPAM", "SPAM_SINGLETON"].includes(classification),
        );

      assets.push({
        type: isNative ? "native" : "token",
        tokenAddress: isNative ? null : token.tokenAddress ?? null,
        symbol: isNative
          ? networkConfig.nativeSymbol
          : metadata.symbol ?? "UNKNOWN",
        name: isNative ? networkConfig.name : metadata.name ?? null,
        decimals: isNative ? networkConfig.nativeDecimals : Number(metadata.decimals ?? 18) || 18,
        rawBalance: hexToRaw(token.tokenBalance),
        usdPrice: price,
        priceUpdatedAt: updatedAt,
        provider: "alchemy",
        spam,
      });
    }

    const entity = findKnownEntity(network, address);
    return {
      network,
      address,
      nativeSymbol: networkConfig.nativeSymbol,
      isContract: null,
      contractLabel: entity?.label ?? null,
      assets,
      provider: "alchemy",
      providers: ["alchemy"],
      raw: { tokens },
    };
  }

  async getHolders(): Promise<HolderRecord[]> {
    throw new ProviderError(
      "Alchemy does not provide token-holder discovery. Use Ethplorer for candidate discovery.",
      "DISCOVERY_UNSUPPORTED",
    );
  }

  async getWallet(
    network: NetworkId,
    address: string,
    ctx: RequestContext,
  ): Promise<WalletSnapshot> {
    const cacheKey = `alchemy:wallet:${network}:${address.toLowerCase()}`;
    const cached = cacheGet<WalletSnapshot>(cacheKey);
    if (cached) return cached;
    const [snapshot] = await this.getWallets(network, [address], ctx);
    if (!snapshot) {
      throw new ProviderError(
        `Alchemy returned no portfolio data for ${address}`,
        "EMPTY_RESPONSE",
      );
    }
    return snapshot;
  }

  async health(ctx?: RequestContext): Promise<HealthResult> {
    if (!this.apiKey) {
      return {
        ok: false,
        status: "missing",
        message:
          "ALCHEMY_API_KEY is not configured. Add a key to enable multi-chain portfolio verification.",
      };
    }
    const started = Date.now();
    try {
      const response = await fetchJson<AlchemyRpcResponse>(
        `https://eth-mainnet.g.alchemy.com/v2/${this.requireKey()}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        },
        {
          provider: "alchemy",
          networkId: "ethereum",
          endpoint: "rpc:eth_chainId",
          sessionId: ctx?.sessionId ?? null,
          signal: ctx?.signal,
          apiKey: this.apiKey,
          timeoutMs: 15_000,
          maxRetries: 1,
        },
      );
      if (response.error) {
        return {
          ok: false,
          status: "error",
          message: `Alchemy RPC error: ${response.error.message}`,
          latencyMs: Date.now() - started,
        };
      }
      return {
        ok: true,
        status: "configured",
        message: `Alchemy reachable. Ethereum chain id ${response.result}.`,
        latencyMs: Date.now() - started,
        details: {
          portfolioEndpoint: "assets/tokens/by-address",
          networks: ["eth-mainnet", "bnb-mainnet", "polygon-mainnet", "arb-mainnet", "base-mainnet", "opt-mainnet", "avalanche-mainnet"],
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

export const alchemy = new AlchemyAdapter();

/** Alchemy cannot discover wallets — it is a balance verifier only. */
export const alchemyHolders = async (): Promise<HolderRecord[]> => {
  throw new ProviderError(
    "Alchemy does not provide token-holder discovery. Use Ethplorer for candidate discovery.",
    "DISCOVERY_UNSUPPORTED",
  );
};
