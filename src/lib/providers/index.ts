import "server-only";

import { NETWORK_MAP, type NetworkId, type ProviderId } from "@/lib/config";
import { alchemy } from "./alchemy";
import { blockscout } from "./blockscout";
import { coingecko } from "./coingecko";
import { getApiKey, syncProviderKeys } from "./credentials";
import { dia } from "./dia";
import { etherscan } from "./etherscan";
import { ethplorer } from "./ethplorer";
import { goldrush } from "./goldrush";
import { helius } from "./helius";
import { describeError, ProviderError, ProviderPausedError } from "./http";
import { routescan } from "./routescan";
import type { HealthResult, ProviderAdapter, RequestContext, WalletSnapshot } from "./types";

const adapters: Partial<Record<ProviderId, ProviderAdapter>> = {
  ethplorer,
  alchemy,
  helius,
  goldrush,
  blockscout,
  routescan,
  etherscan,
};

export async function configureAdapters(): Promise<void> {
  await syncProviderKeys();
  for (const adapter of [ethplorer, alchemy, helius, goldrush, blockscout, routescan, etherscan, coingecko]) {
    adapter.setKey(await getApiKey(adapter.id));
  }
}

/** Real connectivity probe, run only on operator request (it consumes quota). */
export async function probeProvider(id: ProviderId): Promise<HealthResult> {
  await configureAdapters();
  const adapter = id === "dia" ? dia : id === "coingecko" ? coingecko : adapters[id];
  if (!adapter) return { ok: false, status: "not-activated", message: "No adapter" };
  return adapter.health();
}

/** Ethplorer is last on Ethereum so its scarce quota is kept for discovery and BNB Chain. */
const BALANCE_ORDER: ProviderId[] = ["routescan", "alchemy", "etherscan", "blockscout", "ethplorer"];

export async function getWalletSnapshot(
  network: NetworkId,
  address: string,
  preference: string,
  ctx: RequestContext,
): Promise<WalletSnapshot> {
  await configureAdapters();
  const order = BALANCE_ORDER.includes(preference as ProviderId)
    ? [preference as ProviderId, ...BALANCE_ORDER.filter((id) => id !== preference)]
    : BALANCE_ORDER;
  const errors: string[] = [];
  const pauses: Date[] = [];
  let hardFailures = 0;

  for (const id of order) {
    const adapter = adapters[id];
    if (!adapter?.supportsBalances(network) || !(id === "routescan" || (await getApiKey(id)))) continue;
    try {
      return await adapter.getWallet(network, address, { ...ctx, excludeSpam: true });
    } catch (error) {
      if (error instanceof ProviderError && (error.code === "CANCELLED" || error.code === "NOT_CONFIGURED")) {
        if (error.code === "CANCELLED") throw error;
        continue;
      }
      if (error instanceof ProviderPausedError) pauses.push(error.retryAt);
      else hardFailures += 1;
      errors.push(describeError(error));
    }
  }
  if (pauses.length && !hardFailures) {
    const retryAt = new Date(Math.min(...pauses.map((date) => date.getTime())));
    throw new ProviderPausedError(errors.join("; "), retryAt);
  }
  throw new ProviderError(
    errors.length ? errors.join("; ") : `No balance provider is configured for ${NETWORK_MAP[network].name}`,
    errors.length ? "ALL_PROVIDERS_FAILED" : "NO_PROVIDER",
  );
}
