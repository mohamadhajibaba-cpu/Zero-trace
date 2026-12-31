import type { NetworkId, ProviderId } from "@/lib/config";
import { isSpamToken } from "@/lib/config";
import {
  percentOf,
  rawToDecimal,
  rawTimesPriceToMicro,
  sumMicro,
} from "@/lib/decimal";
import type { AssetBalance, WalletSnapshot } from "./types";

/**
 * Provider-neutral valuation.
 *
 * Every adapter produces RawWallet records in the smallest token unit. This
 * module normalises, deduplicates, prices and excludes assets using BigInt
 * arithmetic, then produces the WalletSnapshot persisted to PostgreSQL.
 */

export interface RawAsset {
  type: "native" | "token";
  tokenAddress: string | null;
  symbol: string;
  name: string | null;
  decimals: number;
  rawBalance: string;
  usdPrice: string | null;
  priceUpdatedAt: number | null;
  provider: ProviderId;
  spam?: boolean;
  priceProvider?: ProviderId | null;
  priceSource?: string | null;
  priceFetchedAt?: string | null;
  priceVolume24h?: number | null;
}

export interface RawWallet {
  network: NetworkId;
  address: string;
  nativeSymbol: string;
  isContract: boolean | null;
  contractLabel: string | null;
  assets: RawAsset[];
  provider: ProviderId;
  providers: ProviderId[];
  raw: unknown;
  truncated?: boolean;
}

export interface SnapshotOptions {
  excludeSpam: boolean;
}

interface SnapshotMeta {
  network: NetworkId;
  address: string;
  nativeSymbol: string;
  provider: ProviderId;
  providers: ProviderId[];
  isContract: boolean | null;
  contractLabel: string | null;
  raw: unknown;
}

export function toBigInt(value: string | number | null | undefined): bigint {
  try {
    if (value === null || value === undefined || value === "") return 0n;
    return BigInt(String(value));
  } catch {
    return 0n;
  }
}

export function parsePrice(value: unknown): string | null {
  if (value === null || value === undefined || value === false) return null;
  const text = String(value).trim();
  if (!text) return null;
  const num = Number(text);
  if (!Number.isFinite(num) || num <= 0) return null;
  return text;
}

function assetKey(asset: { type: "native" | "token"; tokenAddress: string | null }): string {
  return asset.type === "native" ? "native" : (asset.tokenAddress || "").toLowerCase();
}

function summarize(meta: SnapshotMeta, assets: AssetBalance[]): WalletSnapshot {
  const included = assets.filter((asset) => !asset.excluded);
  const totalUsdMicro = sumMicro(included.map((asset) => asset.usdValueMicro));
  const grossUsdMicro = sumMicro(
    assets.filter((asset) => asset.priced).map((asset) => asset.usdValueMicro),
  );
  const native = assets.find((asset) => asset.type === "native");
  const pricedCount = included.filter((asset) => asset.priced).length;
  const unpricedCount = assets.filter((asset) => !asset.priced).length;
  const excludedCount = assets.filter((asset) => asset.excluded).length;
  const pricedValuePercent =
    grossUsdMicro > 0n ? percentOf(totalUsdMicro, grossUsdMicro) : 0;
  const pricedAssetPercent =
    assets.length > 0 ? percentOf(BigInt(included.length), BigInt(assets.length)) : 0;

  return {
    network: meta.network,
    address: meta.address,
    nativeSymbol: meta.nativeSymbol,
    nativeQuantity: native?.quantity ?? "0",
    nativeUsdMicro: native && !native.excluded ? native.usdValueMicro : 0n,
    assets,
    totalUsdMicro,
    grossUsdMicro,
    pricedUsdMicro: totalUsdMicro,
    pricedCount,
    unpricedCount,
    excludedCount,
    pricedValuePercent,
    pricedAssetPercent,
    provider: meta.provider,
    providers: meta.providers,
    fetchedAt: new Date().toISOString(),
    isContract: meta.isContract,
    contractLabel: meta.contractLabel,
    raw: meta.raw,
  };
}

/** Spam tokens can embed NUL bytes, which PostgreSQL rejects. */
const clean = (value: string | null) => value?.replace(/\u0000/g, "") ?? null;

export function buildSnapshot(raw: RawWallet, options: SnapshotOptions): WalletSnapshot {
  const seen = new Set<string>();
  const assets: AssetBalance[] = [];

  for (const item of raw.assets) {
    const key = assetKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const rawBalance = toBigInt(item.rawBalance);
    const decimals = Math.max(0, Math.min(36, Number(item.decimals) || 0));
    const quantity = rawToDecimal(rawBalance, decimals, decimals);
    const usdPrice = parsePrice(item.usdPrice);
    const usdValueMicro = usdPrice
      ? rawTimesPriceToMicro(rawBalance, decimals, usdPrice)
      : 0n;
    const spam = isSpamToken({
      symbol: item.symbol,
      name: item.name,
      address: item.tokenAddress,
      providerSpam: item.spam,
    });

    let excluded = false;
    let exclusionReason: string | null = null;
    if (rawBalance === 0n) {
      excluded = true;
      exclusionReason = "Zero-value holding";
    } else if (spam && options.excludeSpam) {
      excluded = true;
      exclusionReason = "Known spam token";
    } else if (!usdPrice) {
      excluded = true;
      exclusionReason = "Unpriced asset";
    } else if (usdValueMicro <= 0n) {
      excluded = true;
      exclusionReason = "Zero-value holding";
    }

    assets.push({
      type: item.type,
      tokenAddress: item.tokenAddress,
      symbol: clean(item.symbol) || (item.type === "native" ? raw.nativeSymbol : "UNKNOWN"),
      name: clean(item.name),
      decimals,
      rawBalance: rawBalance.toString(),
      quantity,
      usdPrice,
      usdValueMicro,
      priced: Boolean(usdPrice) && usdValueMicro > 0n,
      spam,
      excluded,
      exclusionReason,
      provider: item.provider,
      priceUpdatedAt: item.priceUpdatedAt,
      priceProvider: item.priceProvider ?? null,
      priceSource: item.priceSource ?? null,
      priceFetchedAt: item.priceFetchedAt ?? null,
      priceVolume24h: item.priceVolume24h ?? null,
    });
  }

  assets.sort((a, b) => {
    if (a.usdValueMicro === b.usdValueMicro) return a.symbol.localeCompare(b.symbol);
    return a.usdValueMicro > b.usdValueMicro ? -1 : 1;
  });

  const snapshot = summarize(
    {
      network: raw.network,
      address: raw.address,
      nativeSymbol: raw.nativeSymbol,
      provider: raw.provider,
      providers: Array.from(new Set(raw.providers)),
      isContract: raw.isContract,
      contractLabel: raw.contractLabel,
      raw: raw.raw,
    },
    assets,
  );
  snapshot.truncated = Boolean(raw.truncated);
  return snapshot;
}

export type Outcome = "qualifying" | "above_range" | "below_range" | "incomplete";

/**
 * A wallet is only "below range" when nothing unresolved could lift it over the
 * minimum. Verified value above the maximum is definitive either way.
 */
export function classifyWallet(input: {
  verifiedUsd: number;
  unverifiedUsd: number;
  truncated: boolean;
  deferred: boolean;
  unpricedCount?: number;
  min: number;
  max: number;
}): { outcome: Outcome; complete: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (input.truncated) reasons.push("Provider returned a truncated token list");
  if (input.deferred) reasons.push("A price lookup is waiting for provider quota");
  if ((input.unpricedCount ?? 0) > 0) reasons.push(`${input.unpricedCount} assets have no fresh verified price`);
  if (input.unverifiedUsd > 0) {
    reasons.push(`About $${Math.round(input.unverifiedUsd).toLocaleString("en-US")} has no fresh, reliable price`);
  }
  const complete = reasons.length === 0;
  let outcome: Outcome;
  if (input.verifiedUsd > input.max) outcome = "above_range";
  else if (input.verifiedUsd >= input.min) outcome = "qualifying";
  else if (input.truncated || input.deferred || (input.unpricedCount ?? 0) > 0 || input.verifiedUsd + input.unverifiedUsd >= input.min) outcome = "incomplete";
  else outcome = "below_range";
  return { outcome, complete, reasons };
}
