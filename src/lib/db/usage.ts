import "server-only";

import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { providerUsage } from "@/db/schema";
import type { ProviderId } from "@/lib/config";

/**
 * Per-provider, per-chain usage counters.
 *
 * A daily rollup row is upserted for every request so quota checks never need
 * to scan the full api_usage log. Counters are separate per provider and per
 * chain, matching the capability model.
 */

export interface ProviderUsageRow {
  provider: string;
  networkId: string;
  windowStart: string;
  requests: number;
  errors: number;
  rateLimited: number;
  lastSuccessAt: string | null;
  lastError: string | null;
}

function dayWindow(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function recordProviderUsage(
  provider: ProviderId | string,
  networkId: string | null | undefined,
  status: "success" | "error" | "rate_limited" | "cached",
  errorMessage?: string | null,
): Promise<void> {
  const window = dayWindow();
  const chain = networkId ?? "all";
  try {
    await db
      .insert(providerUsage)
      .values({
        provider,
        networkId: chain,
        windowStart: window,
        requests: 1,
        errors: status === "error" ? 1 : 0,
        rateLimited: status === "rate_limited" ? 1 : 0,
        lastSuccessAt: status === "success" ? new Date() : null,
        lastError: status === "error" ? (errorMessage?.slice(0, 500) ?? null) : null,
      })
      .onConflictDoUpdate({
        target: [providerUsage.provider, providerUsage.networkId, providerUsage.windowStart],
        set: {
          requests: sql`${providerUsage.requests} + 1`,
          errors: sql`${providerUsage.errors} + ${status === "error" ? 1 : 0}`,
          rateLimited: sql`${providerUsage.rateLimited} + ${status === "rate_limited" ? 1 : 0}`,
          lastSuccessAt:
            status === "success"
              ? sql`greatest(coalesce(${providerUsage.lastSuccessAt}, now()), now())`
              : providerUsage.lastSuccessAt,
          lastError:
            status === "error"
              ? (errorMessage?.slice(0, 500) ?? null)
              : providerUsage.lastError,
          updatedAt: new Date(),
        },
      });
  } catch {
    // Usage accounting must never break a request.
  }
}

export async function getProviderUsageRows(): Promise<ProviderUsageRow[]> {
  try {
    const rows = await db.select().from(providerUsage).orderBy(providerUsage.provider, providerUsage.networkId);
    return rows.map((row) => ({
      provider: row.provider,
      networkId: row.networkId,
      windowStart: row.windowStart.toISOString(),
      requests: row.requests,
      errors: row.errors,
      rateLimited: row.rateLimited,
      lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
      lastError: row.lastError,
    }));
  } catch {
    return [];
  }
}

export interface ProviderChainUsage {
  provider: string;
  networkId: string;
  requests: number;
  errors: number;
  rateLimited: number;
  lastSuccessAt: string | null;
}

/** Aggregate usage per provider and chain over the requested window. */
export async function getProviderChainUsage(
  sinceMs = 24 * 60 * 60 * 1000,
): Promise<ProviderChainUsage[]> {
  const since = new Date(Date.now() - sinceMs);
  try {
    const rows = await db
      .select({
        provider: providerUsage.provider,
        networkId: providerUsage.networkId,
        requests: sql<number>`coalesce(sum(${providerUsage.requests}), 0)::int`,
        errors: sql<number>`coalesce(sum(${providerUsage.errors}), 0)::int`,
        rateLimited: sql<number>`coalesce(sum(${providerUsage.rateLimited}), 0)::int`,
        lastSuccessAt: sql<string | null>`max(${providerUsage.lastSuccessAt})`,
      })
      .from(providerUsage)
      .where(gte(providerUsage.windowStart, since))
      .groupBy(providerUsage.provider, providerUsage.networkId);
    return rows.map((row) => ({
      provider: row.provider,
      networkId: row.networkId,
      requests: Number(row.requests),
      errors: Number(row.errors),
      rateLimited: Number(row.rateLimited),
      lastSuccessAt: row.lastSuccessAt,
    }));
  } catch {
    return [];
  }
}

/** Remaining requests for a provider/chain given a documented daily limit. */
export async function getProviderRemaining(
  provider: string,
  dailyLimit: number,
  networkId?: string,
): Promise<{ used: number; remaining: number; exhausted: boolean }> {
  const rows = await getProviderChainUsage();
  const used = rows
    .filter(
      (row) =>
        row.provider === provider &&
        (networkId === undefined || row.networkId === networkId || row.networkId === "all"),
    )
    .reduce((sum, row) => sum + row.requests, 0);
  return {
    used,
    remaining: Math.max(0, dailyLimit - used),
    exhausted: used >= dailyLimit,
  };
}

export { and, eq };
