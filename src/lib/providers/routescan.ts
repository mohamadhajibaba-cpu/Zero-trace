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

const ROUTESCAN_BASE = "https://api.routescan.io/v2/network/mainnet/evm";

/**
 * Chains verified against the live Routescan API. BSC (56) returns
 * "chain not supported" on both the Etherscan-compatible and Data APIs, so it
 * is disabled dynamically rather than assumed available.
 */
const VERIFIED_CHAINS: Record<number, NetworkId> = { 1: "ethereum" };

interface RoutescanEtherscanResponse {
  status?: string;
  message?: string;
  result?: unknown;
}

interface RoutescanHolder {
  TokenHolderAddress?: string;
  TokenHolderQuantity?: string;
}

interface RoutescanTokenBalance {
  TokenAddress?: string;
  TokenName?: string;
  TokenSymbol?: string;
  TokenQuantity?: string;
  TokenDivisor?: string;
  TokenPriceUSD?: string;
}

interface RoutescanBalanceMulti {
  account?: string;
  balance?: string;
}

interface RoutescanTransfer {
  from?: string;
  to?: string;
  tokenAddress?: string;
  tokenSymbol?: string;
  tokenDecimals?: number;
  amount?: string;
  timestamp?: string;
  txHash?: string;
}

interface RoutescanDataResponse<T> {
  items?: T[];
  link?: { next?: string | null };
}

function chainId(network: NetworkId): number | null {
  return NETWORK_MAP[network].chainId ?? null;
}

function isEvmAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

export class RoutescanAdapter implements ProviderAdapter {
  readonly id = "routescan" as const;
  private apiKey: string | null = null;

  setKey(apiKey: string | null): void {
    this.apiKey = apiKey;
  }

  supportsDiscovery(): boolean {
    return true;
  }

  supportsBalances(network: NetworkId): boolean {
    const id = chainId(network);
    return id !== null && VERIFIED_CHAINS[id] === network;
  }

  private base(network: NetworkId): string {
    const id = chainId(network);
    if (id === null) {
      throw new ProviderError(`Routescan does not index ${network}`, "UNSUPPORTED_NETWORK");
    }
    return `${ROUTESCAN_BASE}/${id}`;
  }

  private params(extra: Record<string, string> = {}): Record<string, string> {
    return extra;
  }

  private async etherscan<T>(
    network: NetworkId,
    module: string,
    action: string,
    extra: Record<string, string>,
    ctx: RequestContext,
  ): Promise<T> {
    const query = new URLSearchParams(
      this.params({ module, action, ...extra }),
    );
    const data = await fetchJson<RoutescanEtherscanResponse>(
      `${this.base(network)}/etherscan/api?${query.toString()}`,
      { headers: this.apiKey ? { apikey: this.apiKey } : {} },
      {
        provider: "routescan",
        networkId: network,
        endpoint: `etherscan:${module}.${action}`,
        sessionId: ctx.sessionId,
        signal: ctx.signal,
        apiKey: this.apiKey,
        timeoutMs: 30_000,
      },
    );
    if (data.status === "0") {
      if (/no (data|tokens|records|transactions)/i.test(data.message ?? "")) return [] as T;
      throw new ProviderError(
        `Routescan: ${data.message || "request failed"}`,
        "ROUTESCAN_ERROR",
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
    const cacheKey = `routescan:holders:${network}:${tokenAddress.toLowerCase()}:${limit}`;
    const cached = cacheGet<HolderRecord[]>(cacheKey);
    if (cached) return cached;

    const holders: HolderRecord[] = [];
    if (!this.supportsBalances(network)) throw new ProviderError("Routescan does not index BNB Chain", "UNSUPPORTED_NETWORK");
    const pageSize = Math.min(100, Math.max(10, limit));
    const pages = Math.min(5, Math.ceil(limit / pageSize));

    for (let page = 1; page <= pages; page += 1) {
      const result = await this.etherscan<RoutescanHolder[]>(
        network,
        "token",
        "tokenholderlist",
        {
          contractaddress: tokenAddress,
          page: String(page),
          offset: String(pageSize),
        },
        ctx,
      );
      if (!Array.isArray(result)) break;
      for (const holder of result) {
        if (!holder.TokenHolderAddress || !isEvmAddress(holder.TokenHolderAddress) || !/^\d+$/.test(holder.TokenHolderQuantity ?? "")) continue;
        holders.push({
          address: holder.TokenHolderAddress,
          rawBalance: holder.TokenHolderQuantity ?? "0",
          balance: Number(holder.TokenHolderQuantity ?? 0),
          share: null,
        });
        if (holders.length >= limit) break;
      }
      if (holders.length >= limit || result.length < pageSize) break;
    }

    cacheSet(cacheKey, holders, 5 * 60_000);
    return holders;
  }

  async getWallets(
    network: NetworkId,
    addresses: string[],
    ctx: RequestContext,
  ): Promise<WalletSnapshot[]> {
    const snapshots: WalletSnapshot[] = [];
    for (const address of addresses) {
      const cacheKey = `routescan:wallet:${network}:${address.toLowerCase()}`;
      const cached = cacheGet<WalletSnapshot>(cacheKey);
      if (cached) {
        snapshots.push(cached);
        continue;
      }
      const snapshot = await this.getWallet(network, address, ctx);
      cacheSet(cacheKey, snapshot, 2 * 60_000);
      snapshots.push(snapshot);
    }
    return snapshots;
  }

  async getWallet(
    network: NetworkId,
    address: string,
    ctx: RequestContext,
  ): Promise<WalletSnapshot> {
    if (!this.supportsBalances(network)) throw new ProviderError("Routescan does not index BNB Chain", "UNSUPPORTED_NETWORK");
    const networkConfig = NETWORK_MAP[network];
    const assets: RawAsset[] = [];

    // Native balance (keyless balancemulti supports up to 20 addresses).
    const balances = await this.etherscan<RoutescanBalanceMulti[]>(
      network,
      "account",
      "balancemulti",
      { address, tag: "latest" },
      ctx,
    );
    const native = Array.isArray(balances) ? balances[0] : undefined;
    assets.push({
      type: "native",
      tokenAddress: null,
      symbol: networkConfig.nativeSymbol,
      name: networkConfig.name,
      decimals: networkConfig.nativeDecimals,
      rawBalance: native?.balance ?? "0",
      usdPrice: null,
      priceUpdatedAt: null,
      provider: "routescan",
    });

    // ERC-20 holdings, up to 3 pages. A full third page means truncated.
    const tokenBalances: RoutescanTokenBalance[] = [];
    let truncated = false;
    for (let page = 1; page <= 10; page += 1) {
      const rows = await this.etherscan<RoutescanTokenBalance[]>(
        network,
        "account",
        "addresstokenbalance",
        { address, page: String(page), offset: "100" },
        ctx,
      );
      if (!Array.isArray(rows)) throw new ProviderError("Routescan returned no token list", "INVALID_RESPONSE");
      tokenBalances.push(...rows);
      if (rows.length < 100) break;
      truncated = page === 10;
    }
    if (!native?.balance) throw new ProviderError("Routescan returned no native balance", "INVALID_RESPONSE");
    if (Array.isArray(tokenBalances)) {
      for (const token of tokenBalances) {
        if (!token.TokenAddress || !isEvmAddress(token.TokenAddress) || !/^\d+$/.test(token.TokenQuantity ?? "")) continue;
        const decimals = Number(token.TokenDivisor ?? 18);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) continue;
        const price = token.TokenPriceUSD ? Number(token.TokenPriceUSD) : null;
        assets.push({
          type: "token",
          tokenAddress: token.TokenAddress,
          symbol: token.TokenSymbol ?? "UNKNOWN",
          name: token.TokenName ?? null,
          decimals,
          rawBalance: token.TokenQuantity ?? "0",
          usdPrice: price !== null && Number.isFinite(price) && price > 0 ? String(price) : null,
          priceUpdatedAt: null,
          provider: "routescan",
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
      provider: "routescan",
      providers: ["routescan"],
      truncated,
      raw: null,
    };
    return buildSnapshot(raw, { excludeSpam: ctx.excludeSpam ?? true });
  }

  /** eth_getCode. EIP-7702 delegated accounts (0xef0100…) remain user wallets. */
  async isContract(network: NetworkId, address: string, ctx: RequestContext): Promise<boolean> {
    const query = new URLSearchParams(this.params({ module: "proxy", action: "eth_getCode", address, tag: "latest" }));
    const data = await fetchJson<{ result?: string }>(`${this.base(network)}/etherscan/api?${query}`, {}, {
      provider: "routescan",
      networkId: network,
      endpoint: "etherscan:proxy.eth_getCode",
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      apiKey: this.apiKey,
    });
    if (typeof data.result !== "string" || !data.result.startsWith("0x")) {
      throw new ProviderError("Routescan contract check failed", "INVALID_RESPONSE");
    }
    return data.result !== "0x" && !data.result.startsWith("0xef0100");
  }

  /**
   * Transfer-derived candidate discovery.
   *
   * Collects counterparties from recent ERC-20 transfers of seed addresses.
   * These candidates are explicitly labelled "transfer-derived" and are never
   * described as a complete rich list or exhaustive top-holder index.
   */
  async getTransferCandidates(
    network: NetworkId,
    seedAddresses: string[],
    limit: number,
    ctx: RequestContext,
  ): Promise<HolderRecord[]> {
    if (!this.supportsBalances(network)) return [];
    const candidates = new Map<string, HolderRecord>();
    for (const seed of seedAddresses.slice(0, 5)) {
      const cacheKey = `routescan:transfers:${network}:${seed.toLowerCase()}`;
      const cached = cacheGet<RoutescanTransfer[]>(cacheKey);
      let transfers: RoutescanTransfer[];
      if (cached) {
        transfers = cached;
      } else {
        const query = new URLSearchParams({ limit: "100" });
        const data = await fetchJson<RoutescanDataResponse<RoutescanTransfer>>(
          `${this.base(network)}/address/${seed}/erc20-transfers?${query.toString()}`,
          { headers: this.apiKey ? { apikey: this.apiKey } : {} },
          {
            provider: "routescan",
            networkId: network,
            endpoint: "data:erc20-transfers",
            sessionId: ctx.sessionId,
            signal: ctx.signal,
            apiKey: this.apiKey,
            timeoutMs: 30_000,
          },
        );
        transfers = data.items ?? [];
        cacheSet(cacheKey, transfers, 5 * 60_000);
      }
      for (const transfer of transfers) {
        for (const counterparty of [transfer.from, transfer.to]) {
          if (!counterparty || !isEvmAddress(counterparty)) continue;
          if (counterparty.toLowerCase() === seed.toLowerCase()) continue;
          if (counterparty === "0x0000000000000000000000000000000000000000") continue;
          if (!candidates.has(counterparty.toLowerCase())) {
            candidates.set(counterparty.toLowerCase(), {
              address: counterparty,
              rawBalance: "0",
              balance: 0,
              share: null,
            });
          }
        }
        if (candidates.size >= limit) break;
      }
      if (candidates.size >= limit) break;
    }
    return Array.from(candidates.values()).slice(0, limit);
  }

  async health(ctx?: RequestContext): Promise<HealthResult> {
    const started = Date.now();
    const chainResults: Record<string, unknown> = {};
    let healthy = 0;
    for (const network of ["ethereum", "bsc"] as NetworkId[]) {
      const id = chainId(network);
      if (id === null) continue;
      try {
        const query = new URLSearchParams({
          module: "account",
          action: "balance",
          address: "0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe",
          tag: "latest",
        });
        const data = await fetchJson<RoutescanEtherscanResponse>(
          `${ROUTESCAN_BASE}/${id}/etherscan/api?${query.toString()}`,
          { headers: this.apiKey ? { apikey: this.apiKey } : {} },
          {
            provider: "routescan",
            networkId: network,
            endpoint: "health:balance",
            sessionId: ctx?.sessionId ?? null,
            signal: ctx?.signal,
            apiKey: this.apiKey,
            timeoutMs: 15_000,
            maxRetries: 1,
          },
        );
        const ok = data.status === "1";
        chainResults[network] = { chainId: id, ok, message: data.message ?? (ok ? "OK" : "failed") };
        if (ok) healthy += 1;
      } catch (error) {
        chainResults[network] = { chainId: id, ok: false, message: describeError(error) };
      }
    }
    return {
      ok: healthy > 0,
      status: healthy > 0 ? "configured" : "error",
      message:
        healthy > 0
          ? `Routescan keyless free tier reachable on ${healthy} chain(s). BSC is disabled when the API reports 'chain not supported'.`
          : "Routescan is unreachable or no supported chain responded.",
      latencyMs: Date.now() - started,
      details: { keyless: !this.apiKey, chains: chainResults, attribution: "Powered by Routescan.io APIs" },
    };
  }
}

export const routescan = new RoutescanAdapter();
