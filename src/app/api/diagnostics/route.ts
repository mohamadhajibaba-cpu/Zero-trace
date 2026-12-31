import { requireAdmin } from "@/lib/auth";
import { asc, sql } from "drizzle-orm";
import { db } from "@/db";
import { scannedTokens } from "@/db/schema";
import { getAppSettings, getRecentEvents } from "@/lib/db/queries";
import { ensureSeeded } from "@/lib/db/seed";
import { errorFromUnknown, json, logApiError } from "@/lib/api";
import { getDailyBudget } from "@/lib/providers/http";
import { getProviderStatuses } from "@/lib/providers/status";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    await ensureSeeded();
    const [providers, events, settings, budget, tokens, hourly, prices, today] = await Promise.all([
      getProviderStatuses(),
      getRecentEvents(80),
      getAppSettings(),
      getDailyBudget(),
      db.select().from(scannedTokens).orderBy(asc(scannedTokens.networkId), asc(scannedTokens.priority)),
      db.execute(sql`
        select extract(epoch from date_trunc('hour', created_at))::float as hour, provider, count(*)::int as n
        from api_usage where created_at > now() - interval '24 hours' group by 1, 2 order by 1`),
      db.execute(sql`
        select network_id as "networkId", token_address as token, provider, usd_price::float as price,
          fetched_at as "priceAt", stale from price_cache order by updated_at desc limit 40`),
      db.execute(sql`select count(*)::int as n from api_usage where created_at > now() - interval '24 hours'`),
    ]);
    return json({
      providers,
      events,
      settings,
      tokens,
      hourly: hourly.rows,
      prices: prices.rows,
      budget: { daily: budget, usedToday: Number(today.rows[0].n) },
      serverTime: Date.now(),
    });
  } catch (error) {
    logApiError("diagnostics", error);
    return errorFromUnknown(error);
  }
}
