import "server-only";

import type { NetworkId, ProviderId } from "@/lib/config";
import { getApiKey } from "./credentials";
import { blockscout } from "./blockscout";
import { ethplorer } from "./ethplorer";
import { describeError, ProviderError, ProviderPausedError } from "./http";
import { routescan } from "./routescan";
import type { HolderRecord, ProviderAdapter, RequestContext } from "./types";

/** Holder-index sources per network. A working balance endpoint does not make a discovery source. */
export async function discoverySources(network: NetworkId): Promise<ProviderAdapter[]> {
  const sources: ProviderAdapter[] = [];
  if (await getApiKey("ethplorer")) sources.push(ethplorer);
  if (network === "ethereum") sources.push(routescan); // Routescan rejects BNB Chain.
  if (await getApiKey("blockscout")) sources.push(blockscout);
  return sources;
}

export async function discoverHolders(network: NetworkId, token: string, limit: number, ctx: RequestContext) {
  const sources = await discoverySources(network);
  const merged = new Map<string, HolderRecord>();
  const report: Array<{ provider: ProviderId; ok: boolean; count: number; error?: string }> = [];
  let retryAt: Date | null = null;

  for (const source of sources) {
    try {
      const holders = await source.getHolders(network, token, limit, ctx);
      report.push({ provider: source.id, ok: true, count: holders.length });
      for (const holder of holders) {
        const key = holder.address.toLowerCase();
        const existing = merged.get(key);
        if (existing) existing.providers = [...new Set([...(existing.providers ?? []), source.id])];
        else merged.set(key, { ...holder, providers: [source.id] });
      }
    } catch (error) {
      if (error instanceof ProviderError && error.code === "CANCELLED") throw error;
      if (error instanceof ProviderPausedError) retryAt = error.retryAt;
      report.push({ provider: source.id, ok: false, count: 0, error: describeError(error) });
    }
  }
  return { holders: [...merged.values()], report, retryAt, ok: report.some((item) => item.ok) };
}
