"use client";

import { useCallback, useEffect, useState } from "react";

export { formatDateTime, formatDuration, formatNumber, formatQuantity, formatTime, formatUsd, timeAgo } from "@/lib/decimal";

const tokenKey = (id: number) => `rws-scan-${id}`;
export const scanToken = (id: number) => (typeof window === "undefined" ? null : window.localStorage.getItem(tokenKey(id)));
export const rememberScan = (id: number, token: string | null) => token && window.localStorage.setItem(tokenKey(id), token);
export const scanAction = (id: number, action: "cancel" | "resume") =>
  api(`/api/scans/${id}`, { method: "POST", body: JSON.stringify({ action }), headers: { "x-scan-token": scanToken(id) ?? "" } });

/** Server enforces permissions; this only decides which controls to show. */
export function useAdmin() {
  const { data } = useData<{ admin: boolean; configured: boolean }>("/api/admin/session", 60_000);
  return { admin: data?.admin ?? false, configured: data?.configured ?? true, known: Boolean(data) };
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers as Record<string, string> | undefined) },
    cache: "no-store",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? `Request failed (${response.status})`);
  return data as T;
}

/** Fetch a URL, optionally polling. `reload` refetches on demand. */
/**
 * Fetch a URL. `intervalMs` may be a number or a function of the current data,
 * so a resource can be polled only while it can still change (a finished scan
 * is read once, a running one keeps updating).
 */
export function useData<T>(url: string | null, intervalMs: number | ((data: T | null) => number) = 0) {
  const [state, setState] = useState<{ url: string; data: T | null; error: string | null } | null>(null);
  const [version, setVersion] = useState(0);
  const current = state && state.url === url ? state : null;
  const interval = typeof intervalMs === "function" ? intervalMs(current?.data ?? null) : intervalMs;
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const load = () =>
      api<T>(url)
        .then((data) => alive && setState({ url, data, error: null }))
        .catch((error: Error) =>
          alive && setState((previous) => ({ url, data: previous?.url === url ? previous.data : null, error: error.message })),
        );
    void load();
    const timer = interval ? setInterval(load, interval) : null;
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [url, interval, version]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { data: current?.data ?? null, error: current?.error ?? null, loading: Boolean(url) && !current, reload };
}

export interface Stats {
  holderRecords: number; unique: number; holderIndexed: number; transferDerived: number; queued: number; processed: number; historicalQualifying: number;
  processing: number; analyzed: number; verified: number; incomplete: number; unverified: number;
  excluded: number; remaining: number; qualifying: number; aboveRange: number; belowRange: number;
  legacy: number; repricing: number; unpricedAssets: number; requests: number;
}

export type ScanStatus = "queued" | "running" | "paused" | "interrupted" | "completed" | "failed" | "cancelled";

export interface ScanSession {
  id: number;
  status: ScanStatus;
  config: { minValue: number; maxValue: number; maxResults: number; networks: string[]; maxCandidates: number };
  progress: { message?: string; discoverySources?: Array<{ provider: string; ok: boolean; count: number; error?: string }> };
  error: string | null;
  pauseReason: string | null;
  resumeAt: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
  heartbeatAt?: string | null;
  stats?: Stats;
}

export interface ResultRow {
  rank: number | null; address: string; networkId: string; totalUsd: number | null; nativeSymbol: string; nativeQuantity: string;
  verifiedAssets: number; unpricedAssets: number; assetCount: number; provider: string; checkedAt: string;
  complete: boolean; explorerPriced: number; unverifiedUsd: number; pricingModel: number; legacy: boolean; historicalUsd: number | null;
  method: string | null; sources: Array<{ symbol: string; provider: string }> | null;
}

export interface Pause { provider: string; reason: string; until: string }

export interface ScanDetail {
  session: ScanSession;
  results: ResultRow[];
  pauses: Pause[];
  budget: { daily: number; usedToday: number };
  serverTime: string;
}

export interface NetworkInfo {
  id: string; name: string; shortName: string; color: string; notes: string; tokenCount: number;
  discoverySources: string[]; available: boolean; supported: boolean;
}

export interface ProviderStatus {
  verified: Record<"discovery" | "balance" | "pricing", string[]>;
  id: string; name: string; tagline: string; docsUrl: string; keyEnv: string; instructions: string[];
  discovery: boolean; balance: boolean; pricing: boolean; chains: string[]; requiresKey: boolean;
  requiresPayment: boolean; attribution: boolean; freeTier: string; note: string; hasKey: boolean;
  keyMasked: string | null; keySource: string; state: string; pause: Pause | null;
  quota: Array<{ seconds: number; limit: number; used: number }>;
  counts: { minute: number; hour: number; day: number; errors: number; rateLimited: number };
  lastSuccessAt: string | null; lastError: string | null;
}

export type Tone = "emerald" | "amber" | "red" | "blue" | "muted";

export const STATUS_TONE: Record<ScanStatus, Tone> = {
  queued: "blue", running: "blue", paused: "amber", interrupted: "amber", completed: "emerald", failed: "red", cancelled: "muted",
};

export const PROVIDER_TONE: Record<string, Tone> = {
  reachable: "emerald", "rate-limited": "amber", degraded: "amber", unavailable: "red", missing: "muted",
  "not-tested": "muted", disabled: "muted",
};

/** A scan can be pushed forward whenever work is still queued or unverified. */
export const resumable = (session: ScanSession) =>
  ["paused", "interrupted", "cancelled", "failed"].includes(session.status) ||
  (session.status === "completed" && ((session.stats?.remaining ?? 0) > 0 || (session.stats?.historicalQualifying ?? 0) > 0));

export const explorer = (network: string, address: string) =>
  `${network === "bsc" ? "https://bscscan.com" : "https://etherscan.io"}/address/${address}`;

export const windowLabel = (seconds: number) =>
  seconds === 1 ? "second" : seconds === 60 ? "minute" : seconds === 3600 ? "hour" : seconds === 86400 ? "day" : seconds === 604800 ? "week" : "30 days";
