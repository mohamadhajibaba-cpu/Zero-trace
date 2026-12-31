import "server-only";

import { TOKEN_SEEDS, type NetworkId, type ProviderId } from "@/lib/config";
import { microToNumber, percentOf, rawTimesPriceToMicro, sumMicro } from "@/lib/decimal";
import { resolvePrice } from "@/lib/pricing";
import type { AssetBalance, RequestContext, WalletSnapshot } from "./types";

/** Release valuation policy: only timestamped, fresh quotes are verified. */
const MAX_PRICE_AGE = 24 * 3600;
const MIN_VOLUME = 10_000;
const MAX_LOOKUPS = 12;
export type PriceConfidence = "dated" | "cross-checked" | "explorer" | "none";
export interface VerifiedSnapshot extends WalletSnapshot {
  unverifiedUsdMicro: bigint;
  deferredUntil: Date | null;
  explorerPriced: number;
}

function fresh(asset: AssetBalance, now: number): boolean {
  if (!asset.usdPrice || asset.priceUpdatedAt === null) return false;
  const age = now / 1000 - asset.priceUpdatedAt;
  if (age < -300 || age > MAX_PRICE_AGE) return false;
  if (asset.type === "native") return true;
  // A missing volume field is not proof of liquidity; zero is explicitly illiquid.
  return asset.priceVolume24h !== null && asset.priceVolume24h !== undefined && asset.priceVolume24h >= MIN_VOLUME;
}

export async function verifySnapshot(snapshot: WalletSnapshot, ctx: RequestContext): Promise<VerifiedSnapshot> {
  const now = Date.now();
  const assets: AssetBalance[] = [];
  const waits: number[] = [];
  let lookups = 0;
  const ordered = [...snapshot.assets].sort((a, b) => a.type === "native" ? -1 : b.type === "native" ? 1 : a.usdValueMicro > b.usdValueMicro ? -1 : 1);
  for (const asset of ordered) {
    const raw = BigInt(asset.rawBalance || "0");
    const result: AssetBalance = { ...asset, indicativeUsdMicro: asset.usdValueMicro, usdValueMicro: 0n, priced: false, excluded: true, priceConfidence: "none" };
    assets.push(result);
    const reject = (reason: string, verification: AssetBalance["verification"] = "unlisted") => {
      result.verification = verification;
      result.exclusionReason = reason;
      result.usdPrice = null;
      result.priceProvider = null;
      result.priceFetchedAt = null;
    };
    const accept = (price: string, provider: ProviderId, source: string, at: string, confidence: PriceConfidence) => {
      result.usdPrice = price;
      result.usdValueMicro = rawTimesPriceToMicro(raw, asset.decimals, price);
      result.priced = true;
      result.excluded = false;
      result.exclusionReason = null;
      result.verification = "verified";
      result.priceProvider = provider;
      result.priceSource = source;
      result.priceFetchedAt = at;
      result.priceConfidence = confidence;
    };
    if (raw <= 0n) { reject("Zero balance", "dust"); continue; }
    if (asset.spam) { reject("Suspected spam token", "suspicious"); result.indicativeUsdMicro = 0n; continue; }
    if (fresh(asset, now)) {
      accept(asset.usdPrice!, asset.provider, `${asset.provider} (timestamped)`, new Date(asset.priceUpdatedAt! * 1000).toISOString(), "dated");
      continue;
    }
    if (asset.usdPrice && asset.priceUpdatedAt !== null) {
      reject("Provider price is stale or illiquid", "stale");
      continue;
    }
    // Explorer feeds without a timestamp are indicative only, never verified.
    if (asset.usdPrice && asset.priceUpdatedAt === null) {
      reject("Undated explorer price — excluded from verified total", "unlisted");
      result.priceConfidence = "explorer";
    }
    const native = asset.type === "native";
    if (!native && lookups >= MAX_LOOKUPS) {
      if (!asset.usdPrice) reject("Price lookup limit reached for this wallet", "deferred");
      continue;
    }
    if (!native) lookups++;
    const token = native ? null : asset.tokenAddress;
    const dia = await resolvePrice("dia", snapshot.network as NetworkId, token, ctx);
    if (dia.status === "verified") {
      const p = Number(dia.quote.usdPrice);
      const agrees = asset.usdPrice === null || Math.abs(p - Number(asset.usdPrice)) / p <= 0.25;
      accept(dia.quote.usdPrice, "dia", dia.quote.source, dia.quote.fetchedAt, agrees && asset.usdPrice ? "cross-checked" : "dated");
      continue;
    }
    if (dia.status === "deferred") waits.push(dia.retryAt.getTime());
    // CoinGecko is an optional, quota-bounded independent fallback.
    const gecko = await resolvePrice("coingecko", snapshot.network as NetworkId, token, ctx);
    if (gecko.status === "verified") {
      accept(gecko.quote.usdPrice, "coingecko", gecko.quote.source, gecko.quote.fetchedAt, "dated");
      continue;
    }
    if (gecko.status === "deferred") waits.push(gecko.retryAt.getTime());
    if (!asset.usdPrice) reject(dia.status === "deferred" || gecko.status === "deferred" ? "Price lookup waiting for quota" : "No provider lists a fresh price", dia.status === "deferred" || gecko.status === "deferred" ? "deferred" : "unlisted");
  }
  assets.sort((a, b) => a.usdValueMicro > b.usdValueMicro ? -1 : a.usdValueMicro < b.usdValueMicro ? 1 : 0);
  const included = assets.filter((a) => !a.excluded);
  const total = sumMicro(included.map((a) => a.usdValueMicro));
  const unverified = sumMicro(assets.filter((a) => a.excluded && a.verification !== "suspicious" && a.verification !== "dust").map((a) => a.indicativeUsdMicro ?? 0n));
  const native = included.find((a) => a.type === "native");
  return { ...snapshot, assets, totalUsdMicro: total, grossUsdMicro: total + unverified, pricedUsdMicro: total,
    nativeUsdMicro: native?.usdValueMicro ?? 0n, unverifiedUsdMicro: unverified, pricedCount: included.length,
    unpricedCount: assets.filter((a) => a.excluded && a.verification !== "dust" && a.verification !== "suspicious").length,
    excludedCount: assets.filter((a) => a.excluded).length,
    pricedValuePercent: total + unverified > 0n ? percentOf(total, total + unverified) : 0,
    pricedAssetPercent: assets.length ? percentOf(BigInt(included.length), BigInt(assets.length)) : 0,
    deferredUntil: waits.length ? new Date(Math.max(...waits)) : null,
    explorerPriced: assets.filter((a) => a.priceConfidence === "explorer").length };
}
