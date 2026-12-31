import "server-only";

import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  appSettings,
  discoveredWallets,
  scanCheckpoints,
  scanEvents,
  scanSessions,
  scannedTokens,
} from "@/db/schema";
import { DEFAULT_SETTINGS, type AppSettings, type NetworkId, type ScanConfig } from "@/lib/config";
import { invalidateSettingsCache } from "@/lib/providers/http";

export async function getVerifiedTokens(networkIds: NetworkId[], perNetwork: number) {
  const rows = await db
    .select()
    .from(scannedTokens)
    .where(and(inArray(scannedTokens.networkId, networkIds), eq(scannedTokens.verified, true)))
    .orderBy(asc(scannedTokens.priority), asc(scannedTokens.id));
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = grouped.get(row.networkId) ?? [];
    if (list.length < perNetwork) list.push(row);
    grouped.set(row.networkId, list);
  }
  // Alternate networks so neither one is starved of quota.
  const lists = [...grouped.values()];
  return Array.from({ length: perNetwork }, (_, i) => lists.flatMap((list) => (list[i] ? [list[i]] : []))).flat();
}

export async function getTokenCountByNetwork(): Promise<Record<string, number>> {
  const rows = await db
    .select({ networkId: scannedTokens.networkId, value: count() })
    .from(scannedTokens)
    .where(eq(scannedTokens.verified, true))
    .groupBy(scannedTokens.networkId);
  return Object.fromEntries(rows.map((row) => [row.networkId, Number(row.value)]));
}

export async function getOrCreateWallet(network: NetworkId, address: string): Promise<number> {
  const result = await db.execute(sql`
    insert into discovered_wallets (network_id, address, normalized_address)
    values (${network}, ${address}, ${address.toLowerCase()})
    on conflict (network_id, normalized_address) do update set updated_at = now()
    returning id`);
  return Number(result.rows[0].id);
}

export async function updateWalletStatus(
  walletId: number,
  patch: { isContract?: boolean | null; isExcluded?: boolean; exclusionReason?: string | null },
) {
  await db.update(discoveredWallets).set({ ...patch, updatedAt: new Date() }).where(eq(discoveredWallets.id, walletId));
}

export async function createScanSession(config: ScanConfig, kind: "scan" | "manual" | "test" = "scan") {
  const [session] = await db
    .insert(scanSessions)
    .values({ kind, status: kind === "manual" ? "completed" : "queued", config, progress: {} })
    .returning();
  return session;
}

export async function deleteScanSession(id: number) {
  await db.delete(scanSessions).where(eq(scanSessions.id, id));
}

export async function logScanEvent(
  sessionId: number | null,
  level: "info" | "warn" | "error" | "success",
  stage: string,
  message: string,
) {
  try {
    await db.insert(scanEvents).values({ sessionId, level, stage, message: message.slice(0, 600) });
  } catch {
    // Diagnostics must never break a scan.
  }
}

export async function getRecentEvents(limit = 100) {
  return db.select().from(scanEvents).orderBy(desc(scanEvents.createdAt)).limit(limit);
}

export async function getScanCheckpoint(sessionId: number, stage: string) {
  const [row] = await db
    .select()
    .from(scanCheckpoints)
    .where(and(eq(scanCheckpoints.sessionId, sessionId), eq(scanCheckpoints.stage, stage)))
    .limit(1);
  return row ?? null;
}

export async function upsertScanCheckpoint(
  sessionId: number,
  stage: string,
  patch: { processedCount?: number; payload?: Record<string, unknown> },
) {
  await db
    .insert(scanCheckpoints)
    .values({ sessionId, stage, ...patch })
    .onConflictDoUpdate({
      target: [scanCheckpoints.sessionId, scanCheckpoints.stage],
      set: { ...patch, updatedAt: new Date() },
    });
}

export async function getAppSettings(): Promise<AppSettings> {
  const rows = await db.select().from(appSettings);
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(rows.map((row) => [row.key, row.value])) } as AppSettings;
}

export async function saveAppSettings(patch: Partial<AppSettings>) {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    await db
      .insert(appSettings)
      .values({ key, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  }
  invalidateSettingsCache();
}
