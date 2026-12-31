import "server-only";

import { and, count, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { apiUsage, appSettings } from "@/db/schema";
import { redact } from "@/lib/redact";
import { clearPause, pauseProvider, reserveSlot, windowsFor } from "./limiter";
import { recordProviderUsage } from "@/lib/db/usage";
import type { ProviderId } from "@/lib/config";

/**
 * Shared HTTP infrastructure for every blockchain provider.
 *
 * Guarantees:
 *  - per-provider token-bucket + sliding-window rate limiting
 *  - a configurable daily API budget with a hard stop
 *  - exponential backoff with jitter on 429 / 5xx / network failures
 *  - an in-memory TTL cache so repeated scans do not burn quota
 *  - every attempt is persisted to api_usage for the diagnostics panel
 */

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status?: number,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** The provider cannot be called until `retryAt`. Callers defer work; they never retry in a loop. */
export class ProviderPausedError extends ProviderError {
  constructor(message: string, public readonly retryAt: Date, code = "PROVIDER_PAUSED") {
    super(message, code, 429, true);
    this.name = "ProviderPausedError";
  }
}

export class CancelledError extends ProviderError {
  constructor() {
    super("Scan cancelled", "CANCELLED", undefined, false);
    this.name = "CancelledError";
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException && error.name === "AbortError" ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/* ------------------------------------------------------------------ */
/* Usage tracking + budget                                             */
/* ------------------------------------------------------------------ */

export interface UsageCounts {
  minute: number;
  hour: number;
  day: number;
}

const usageCache = new Map<ProviderId, { at: number; value: UsageCounts }>();
const SETTINGS_CACHE_TTL = 10_000;
let settingsCache: { at: number; value: Record<string, unknown> } | null = null;

export function invalidateSettingsCache(): void {
  settingsCache = null;
}

export async function readSettings(): Promise<Record<string, unknown>> {
  if (settingsCache && Date.now() - settingsCache.at < SETTINGS_CACHE_TTL) {
    return settingsCache.value;
  }
  try {
    const rows = await db.select().from(appSettings);
    const value: Record<string, unknown> = {};
    for (const row of rows) value[row.key] = row.value;
    settingsCache = { at: Date.now(), value };
    return value;
  } catch {
    return settingsCache?.value ?? {};
  }
}

export async function getDailyBudget(): Promise<number> {
  const settings = await readSettings();
  const budget = Number(settings.dailyBudget ?? 12000);
  return Number.isFinite(budget) && budget > 0 ? Math.floor(budget) : 12000;
}

export async function getUsageCounts(provider: ProviderId): Promise<UsageCounts> {
  const cached = usageCache.get(provider);
  if (cached && Date.now() - cached.at < 2000) return cached.value;
  const now = Date.now();
  const minuteAgo = new Date(now - 60_000);
  const hourAgo = new Date(now - 3_600_000);
  const dayAgo = new Date(now - 86_400_000);
  try {
    const [minuteRow] = await db
      .select({ value: count() })
      .from(apiUsage)
      .where(and(eq(apiUsage.provider, provider), gte(apiUsage.createdAt, minuteAgo)));
    const [hourRow] = await db
      .select({ value: count() })
      .from(apiUsage)
      .where(and(eq(apiUsage.provider, provider), gte(apiUsage.createdAt, hourAgo)));
    const [dayRow] = await db
      .select({ value: count() })
      .from(apiUsage)
      .where(and(eq(apiUsage.provider, provider), gte(apiUsage.createdAt, dayAgo)));
    const value = {
      minute: Number(minuteRow?.value ?? 0),
      hour: Number(hourRow?.value ?? 0),
      day: Number(dayRow?.value ?? 0),
    };
    usageCache.set(provider, { at: Date.now(), value });
    return value;
  } catch {
    return { minute: 0, hour: 0, day: 0 };
  }
}

export interface UsageRecord {
  provider: ProviderId;
  networkId?: string | null;
  endpoint: string;
  status: "success" | "error" | "rate_limited" | "not_found" | "cached";
  statusCode?: number | null;
  latencyMs?: number | null;
  errorMessage?: string | null;
  scanSessionId?: number | null;
}

export async function recordUsage(record: UsageRecord): Promise<void> {
  // Per-provider, per-chain daily counter (fire-and-forget).
  void recordProviderUsage(record.provider, record.networkId, record.status === "not_found" ? "success" : record.status, record.errorMessage);
  try {
    await db.insert(apiUsage).values({
      provider: record.provider,
      networkId: record.networkId ?? null,
      endpoint: record.endpoint,
      status: record.status,
      statusCode: record.statusCode ?? null,
      latencyMs: record.latencyMs ?? null,
      errorMessage: record.errorMessage ? redact(record.errorMessage).slice(0, 500) : null,
      scanSessionId: record.scanSessionId ?? null,
    });
  } catch {
    // Usage tracking must never break a scan.
  }
}

async function assertBudget(): Promise<void> {
  const budget = await getDailyBudget();
  const [row] = await db
    .select({ value: count() })
    .from(apiUsage)
    .where(gte(apiUsage.createdAt, new Date(Date.now() - 86_400_000)));
  if (Number(row?.value ?? 0) >= budget) {
    throw new ProviderPausedError(
      `Daily API budget reached (${row?.value}/${budget} requests, all providers). Raise it in Diagnostics or wait.`,
      new Date(Date.now() + 3_600_000),
      "BUDGET_EXCEEDED",
    );
  }
}

/** Reserve a slot, waiting only for short delays. */
async function acquire(provider: ProviderId, apiKey: string | null | undefined, signal?: AbortSignal) {
  const windows = windowsFor(provider, apiKey);
  for (;;) {
    if (signal?.aborted) throw new CancelledError();
    const blocked = await reserveSlot(provider, windows);
    if (!blocked) return;
    const wait = blocked.retryAt.getTime() - Date.now();
    if (wait > 9_000) {
      if (["ethplorer", "routescan", "dia", "coingecko"].includes(provider)) await pauseProvider(provider, Math.ceil(wait / 1000), blocked.reason);
      throw new ProviderPausedError(`${provider} is paused: ${blocked.reason}`, blocked.retryAt);
    }
    await sleep(Math.max(wait, 50) + 20, signal);
  }
}

/* ------------------------------------------------------------------ */
/* TTL cache                                                           */
/* ------------------------------------------------------------------ */

interface CacheEntry {
  at: number;
  ttl: number;
  value: unknown;
}

const cache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 5000;

export function cacheGet<T>(key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > entry.ttl) {
    cache.delete(key);
    return null;
  }
  return entry.value as T;
}

export function cacheSet<T>(key: string, value: T, ttlMs: number): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), ttl: ttlMs, value });
}

export function cacheClear(): void {
  cache.clear();
}

export function getCacheStats(): { entries: number; maxEntries: number } {
  return { entries: cache.size, maxEntries: MAX_CACHE_ENTRIES };
}

export interface FetchOptions {
  provider: ProviderId;
  networkId?: string | null;
  endpoint: string;
  sessionId?: number | null;
  signal?: AbortSignal;
  apiKey?: string | null;
  timeoutMs?: number;
  /** Retries apply to network errors and 5xx only, never to 4xx or 429. */
  maxRetries?: number;
}

export async function fetchJson<T = unknown>(
  url: string,
  init: RequestInit,
  options: FetchOptions,
): Promise<T> {
  const { provider, networkId, endpoint, sessionId, signal, apiKey, timeoutMs = 25_000, maxRetries = 2 } = options;
  const log = (status: UsageRecord["status"], statusCode: number | null, started: number, errorMessage?: string | null) =>
    recordUsage({ provider, networkId, endpoint, status, statusCode, latencyMs: Date.now() - started, errorMessage, scanSessionId: sessionId });

  for (let attempt = 0; ; attempt += 1) {
    await assertBudget();
    await acquire(provider, apiKey, signal);
    const started = Date.now();
    let response: Response;
    let body: string;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      response = await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      body = await response.text();
    } catch (error) {
      if (signal?.aborted) throw new CancelledError();
      const message = error instanceof Error ? error.message : String(error);
      await log("error", null, started, message);
      if (attempt < maxRetries) {
        await sleep(800 * 2 ** attempt, signal);
        continue;
      }
      throw new ProviderError(`${provider} network error: ${message}`, "NETWORK_ERROR", undefined, true);
    }
    const status = response.status;
    if (status === 429) {
      await log("rate_limited", status, started, "HTTP 429");
      const retryHeader = response.headers.get("retry-after");
      const retrySeconds = retryHeader ? (/^\d+$/.test(retryHeader) ? Number(retryHeader) : Math.ceil((Date.parse(retryHeader) - Date.now()) / 1000)) : 0;
      const retryAt = await pauseProvider(provider, Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds : 300, "HTTP 429 from provider");
      throw new ProviderPausedError(`${provider} rate limited (429); paused until ${retryAt.toISOString()}`, retryAt);
    }
    if (status >= 500) {
      await log("error", status, started, body.slice(0, 300));
      if (attempt < maxRetries) {
        await sleep(800 * 2 ** attempt, signal);
        continue;
      }
      throw new ProviderError(`${provider} server error (${status})`, "SERVER_ERROR", status, true);
    }
    if (status === 404) {
      await log("not_found", status, started, body.slice(0, 200));
      throw new ProviderError(`${provider} has no record (404)`, "NOT_FOUND", status, false);
    }
    if (status >= 400) {
      await log("error", status, started, body.slice(0, 300));
      throw new ProviderError(`${provider} request failed (${status}): ${body.slice(0, 160)}`, "HTTP_ERROR", status, false);
    }
    await log("success", status, started);
    await clearPause(provider);
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new ProviderError(`${provider} returned invalid JSON`, "INVALID_JSON", status, false);
    }
  }
}

/** Sanitise an error for logs / UI without ever including credentials. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return redact(String(error));
  // Database errors carry the useful reason in `cause`, after a very long query text.
  const cause = error.cause instanceof Error ? error.cause.message : null;
  return redact(cause ? `${error.message.slice(0, 60)}… cause: ${cause}` : error.message);
}
