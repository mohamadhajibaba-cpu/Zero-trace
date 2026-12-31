import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { providerCredentials } from "@/db/schema";
import type { ProviderId } from "@/lib/config";
import { decryptSecret, encryptSecret, maskSecret } from "@/lib/crypto";

/**
 * Server-side credential store.
 *
 * Precedence: key saved through the provider configuration page (encrypted in
 * PostgreSQL) > ETHPLORER_API_KEY / ALCHEMY_API_KEY / ... environment variable.
 * Keys are never logged and never returned to the browser in full.
 */

const PROVIDER_IDS: ProviderId[] = [
  "ethplorer",
  "alchemy",
  "helius",
  "goldrush",
  "blockscout",
  "routescan",
  "etherscan",
  "dia",
  "coingecko",
];

const envKeys: Partial<Record<ProviderId, string | null>> = {
  ethplorer: process.env.ETHPLORER_API_KEY || null,
  alchemy: process.env.ALCHEMY_API_KEY || null,
  helius: process.env.HELIUS_API_KEY || null,
  goldrush: process.env.GOLDRUSH_API_KEY || null,
  blockscout: process.env.BLOCKSCOUT_API_KEY || null,
  routescan: process.env.ROUTESCAN_API_KEY || null,
  etherscan: process.env.ETHERSCAN_API_KEY || null,
  dia: process.env.DIA_API_KEY || null,
  coingecko: process.env.COINGECKO_DEMO_API_KEY || null,
};

const memoryKeys: Partial<Record<ProviderId, string>> = {};
let loaded = false;
let loadPromise: Promise<void> | null = null;

async function loadStoredKeys(): Promise<void> {
  if (loaded) return;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const rows = await db.select().from(providerCredentials);
      for (const key of Object.keys(memoryKeys)) delete memoryKeys[key as ProviderId];
      for (const row of rows) {
        try {
          memoryKeys[row.provider as ProviderId] = decryptSecret(row.apiKeyCiphertext);
        } catch {
          // Ignore undecryptable rows rather than failing the whole app.
        }
      }
    } catch {
      // Database may not be reachable yet; env keys still work.
    } finally {
      loaded = true;
      setTimeout(() => {
        loaded = false;
        loadPromise = null;
      }, 15_000).unref?.();
    }
  })();
  return loadPromise;
}

export async function getApiKey(provider: ProviderId): Promise<string | null> {
  await loadStoredKeys();
  return memoryKeys[provider] || envKeys[provider] || null;
}

export async function setApiKey(provider: ProviderId, apiKey: string): Promise<void> {
  await loadStoredKeys();
  const trimmed = apiKey.trim();
  if (!trimmed) throw new Error("API key cannot be empty");
  memoryKeys[provider] = trimmed;
  await db
    .insert(providerCredentials)
    .values({
      provider,
      networkId: "all",
      apiKeyCiphertext: encryptSecret(trimmed),
      keyMasked: maskSecret(trimmed),
    })
    .onConflictDoUpdate({
      target: [providerCredentials.provider, providerCredentials.networkId],
      set: {
        apiKeyCiphertext: encryptSecret(trimmed),
        keyMasked: maskSecret(trimmed),
        updatedAt: new Date(),
      },
    });
}

export async function removeApiKey(provider: ProviderId): Promise<void> {
  await loadStoredKeys();
  delete memoryKeys[provider];
  await db
    .delete(providerCredentials)
    .where(eq(providerCredentials.provider, provider));
}

export interface CredentialSummary {
  provider: ProviderId;
  configured: boolean;
  source: "stored" | "environment" | "none";
  keyMasked: string | null;
}

export async function listCredentials(): Promise<CredentialSummary[]> {
  await loadStoredKeys();
  return PROVIDER_IDS.map((provider) => {
    const stored = memoryKeys[provider];
    const env = envKeys[provider];
    const key = stored || env;
    return {
      provider,
      configured: Boolean(key),
      source: stored ? "stored" : env ? "environment" : "none",
      keyMasked: key ? maskSecret(key) : null,
    };
  });
}

export async function syncProviderKeys(): Promise<void> {
  await loadStoredKeys();
}
