import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/db";

/**
 * Persistent, centralised rate limiter. Every request reserves a slot in
 * PostgreSQL under a per-provider advisory lock, so concurrent scans and
 * multiple server instances share one quota.
 */

export interface Window {
  seconds: number;
  limit: number;
}

export function windowsFor(provider: string, apiKey?: string | null): Window[] {
  const w = (seconds: number, limit: number) => ({ seconds, limit });
  switch (provider) {
    case "ethplorer":
      // Documented shared freekey limits.
      return apiKey === "freekey"
        ? [w(1, 2), w(60, 20), w(3600, 100), w(86400, 1000), w(604800, 3000)]
        : [w(1, 5), w(60, 200)];
    case "routescan":
      return apiKey ? [w(1, 5), w(86400, 100000)] : [w(1, 2), w(86400, 10000)];
    case "dia":
      return [w(1, 4), w(60, 120)];
    case "coingecko":
      return [w(60, apiKey ? 90 : 8), w(2592000, 10000)];
    case "etherscan":
      return [w(1, 3), w(86400, 100000)];
    case "goldrush":
      return [w(1, 1)];
    default:
      return [w(1, 4), w(86400, 50000)];
  }
}

export class SlotUnavailable {
  constructor(public readonly retryAt: Date, public readonly reason: string) {}
}

/** Try to reserve one request slot. Returns null on success. */
export async function reserveSlot(provider: string, windows: Window[]): Promise<SlotUnavailable | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"rate:" + provider}))`);
    const pause = await tx.execute(
      sql`select paused_until, reason from provider_pauses where provider = ${provider} and paused_until > clock_timestamp()`,
    );
    if (pause.rows[0]) {
      return new SlotUnavailable(new Date(pause.rows[0].paused_until as string), String(pause.rows[0].reason));
    }
    let blocked: SlotUnavailable | null = null;
    for (const window of windows) {
      const result = await tx.execute(sql`
        select at + make_interval(secs => ${window.seconds}) as free_at from rate_reservations
        where provider = ${provider} and at > clock_timestamp() - make_interval(secs => ${window.seconds})
        order by at desc offset ${window.limit - 1} limit 1`);
      if (result.rows[0]) {
        const retryAt = new Date(result.rows[0].free_at as string);
        if (!blocked || retryAt > blocked.retryAt) {
          blocked = new SlotUnavailable(retryAt, `local quota ${window.limit}/${window.seconds}s reached`);
        }
      }
    }
    if (blocked) return blocked;
    await tx.execute(sql`insert into rate_reservations (provider, at) values (${provider}, clock_timestamp())`);
    return null;
  });
}

/** Pause after a 429. Back-off grows with consecutive strikes. */
export async function pauseProvider(provider: string, retryAfterSeconds: number, reason: string): Promise<Date> {
  const result = await db.execute(sql`
    insert into provider_pauses (provider, paused_until, reason, strikes)
    values (${provider}, clock_timestamp() + make_interval(secs => ${Math.max(retryAfterSeconds, 60)}), ${reason}, 1)
    on conflict (provider) do update set
      strikes = case when ${reason} like 'local quota%' then provider_pauses.strikes else provider_pauses.strikes + 1 end,
      reason = excluded.reason,
      paused_until = greatest(provider_pauses.paused_until, clock_timestamp() + make_interval(secs => case when ${reason} like 'local quota%' then ${retryAfterSeconds}::int else greatest(
        ${retryAfterSeconds}::int,
        (case when provider_pauses.strikes >= 3 then 3600 when provider_pauses.strikes = 2 then 900 else 300 end)) end))
    returning paused_until`);
  return new Date(result.rows[0].paused_until as string);
}

export async function clearPause(provider: string, includeActive = false /* tests only */): Promise<void> {
  await db.execute(
    includeActive
      ? sql`delete from provider_pauses where provider = ${provider}`
      : sql`delete from provider_pauses where provider = ${provider} and paused_until <= clock_timestamp()`,
  );
}

export async function listPauses(): Promise<Array<{ provider: string; reason: string; until: string }>> {
  const result = await db.execute(
    sql`select provider, reason, paused_until from provider_pauses where paused_until > clock_timestamp()`,
  );
  return result.rows.map((row) => ({
    provider: String(row.provider),
    reason: String(row.reason),
    until: new Date(row.paused_until as string).toISOString(),
  }));
}
