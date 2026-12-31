import "server-only";

import { db } from "@/db";
import {
  appSettings,
  networks,
  providerStatus,
  scannedTokens,
} from "@/db/schema";
import {
  DEFAULT_SETTINGS,
  NETWORKS,
  PROVIDERS,
  TOKEN_SEEDS,
} from "@/lib/config";


let seeded: Promise<void> | null = null;

/** Idempotent bootstrap of networks, verified tokens, settings and providers. */
export function ensureSeeded(): Promise<void> {
  if (!seeded) {
    seeded = doSeed().catch((error) => {
      seeded = null;
      throw error;
    });
  }
  return seeded;
}

async function doSeed(): Promise<void> {
  await db
    .insert(networks)
    .values(
      NETWORKS.map((network) => ({
        id: network.id,
        name: network.name,
        shortName: network.shortName,
        nativeSymbol: network.nativeSymbol,
        nativeDecimals: network.nativeDecimals,
        discoverySupported: network.discovery !== "unsupported",
        discoveryLabel: network.discoveryLabel,
        balanceSupported: network.balance !== "unsupported",
        alchemyNetwork: network.alchemyNetwork ?? null,
        ethplorerBaseUrl: network.ethplorerBaseUrl ?? null,
        explorerAddressUrl: network.explorerAddress,
        explorerTxUrl: network.explorerTx,
        status: network.status,
        notes: network.notes,
      })),
    )
    .onConflictDoNothing();

  await db
    .insert(scannedTokens)
    .values(
      TOKEN_SEEDS.map((token) => ({
        networkId: token.network,
        tokenAddress: token.address,
        symbol: token.symbol,
        name: token.name,
        decimals: token.decimals,
        verified: true,
        priority: token.priority,
        holdersLimit: 50,
      })),
    )
    .onConflictDoNothing();

  await db
    .insert(appSettings)
    .values(
      Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({
        key,
        value: value as unknown as Record<string, unknown>,
      })),
    )
    .onConflictDoNothing();

  await db
    .insert(providerStatus)
    .values(
      PROVIDERS.map((provider) => ({
        provider: provider.id,
        networkId: "all",
        status: "missing",
      })),
    )
    .onConflictDoNothing();
}
