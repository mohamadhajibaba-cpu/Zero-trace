import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { NetworkId, ProviderId } from "@/lib/config";
import { coingecko } from "@/lib/providers/coingecko";
import { dia } from "@/lib/providers/dia";
import { ProviderError, ProviderPausedError } from "@/lib/providers/http";
import type { PriceQuote, PricingAdapter, RequestContext } from "@/lib/providers/types";

const TTL = 1800;
const NEGATIVE_TTL = 86400;
export const MIN_PRICE_VOLUME_USD = 10_000;
export type PriceLookup = { status: "verified"; quote: PriceQuote } | { status: "stale" | "unlisted" } | { status: "deferred"; retryAt: Date };
const inFlight = new Map<string, Promise<PriceLookup>>();
export function isReliable(q: PriceQuote): boolean {
  const age = Date.now() - Date.parse(q.fetchedAt);
  return Number.isFinite(age) && age >= -300000 && age <= 24 * 3600000 && !q.stale && (q.provider !== "dia" || (q.volumeUsd !== null && q.volumeUsd !== undefined && q.volumeUsd >= MIN_PRICE_VOLUME_USD));
}

async function lookup(adapter: PricingAdapter, network: NetworkId, token: string | null, ctx: RequestContext): Promise<PriceLookup> {
  const key = token?.toLowerCase() ?? "native";
  return db.transaction(async (tx) => {
    // Cross-instance lock: concurrent wallets cannot request the same asset twice.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`price:${adapter.id}:${network}:${key}`}))`);
    const cached = await tx.execute(sql`select usd_price,source,fetched_at,stale,volume_usd from price_cache where network_id=${network} and token_address=${key} and provider=${adapter.id} and updated_at>now()-make_interval(secs=>${NEGATIVE_TTL})`);
    const row = cached.rows[0];
    if (row) {
      if (row.usd_price === null) return { status: "unlisted" };
      const age = Date.now() - new Date(row.fetched_at as string).getTime();
      if (row.stale || age > 24 * 3600000 || (row.volume_usd !== null && Number(row.volume_usd) < MIN_PRICE_VOLUME_USD)) return { status: "stale" };
      if (age < TTL * 1000) return { status: "verified", quote: { network, tokenAddress: token, usdPrice: String(row.usd_price), provider: adapter.id as ProviderId, source: String(row.source), fetchedAt: new Date(row.fetched_at as string).toISOString(), stale: false, volumeUsd: row.volume_usd === null ? null : Number(row.volume_usd) } };
    }
    let quote: PriceQuote | null;
    try { quote = await adapter.getPrice(network, token, ctx); }
    catch (e) {
      if (e instanceof ProviderPausedError) return { status: "deferred", retryAt: e.retryAt };
      if (e instanceof ProviderError && e.code !== "CANCELLED") return { status: "deferred", retryAt: new Date(Date.now() + 120000) };
      throw e;
    }
    const usable = quote !== null && isReliable(quote);
    await tx.execute(sql`insert into price_cache(network_id,token_address,provider,usd_price,source,fetched_at,stale,volume_usd)
      values(${network},${key},${adapter.id},${quote ? Number(quote.usdPrice) : null},${quote?.source ?? "not listed"},${quote?.fetchedAt ?? new Date().toISOString()},${quote ? !usable : false},${quote?.volumeUsd ?? null})
      on conflict(network_id,token_address,provider) do update set usd_price=excluded.usd_price,source=excluded.source,fetched_at=excluded.fetched_at,stale=excluded.stale,volume_usd=excluded.volume_usd,updated_at=now()`);
    if (!quote) return { status: "unlisted" };
    return usable ? { status: "verified", quote } : { status: "stale" };
  });
}
export function resolvePrice(source: "dia" | "coingecko", network: NetworkId, token: string | null, ctx: RequestContext): Promise<PriceLookup> {
  const key = `${source}:${network}:${token?.toLowerCase() ?? "native"}`;
  let pending = inFlight.get(key);
  if (!pending) { pending = lookup(source === "dia" ? dia : coingecko, network, token, { ...ctx, signal: undefined }).finally(() => inFlight.delete(key)); inFlight.set(key, pending); }
  return pending;
}
