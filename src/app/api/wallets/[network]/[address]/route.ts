import { sql } from "drizzle-orm";
import { db } from "@/db";
import { DEFAULT_SCAN_CONFIG, NETWORK_MAP, isEvmAddress, type NetworkId } from "@/lib/config";
import { createScanSession, getOrCreateWallet } from "@/lib/db/queries";
import { ensureSeeded } from "@/lib/db/seed";
import { apiError, errorFromUnknown, json, logApiError } from "@/lib/api";
import { saveSnapshot } from "@/lib/engine/discovery";
import { getWalletSnapshot } from "@/lib/providers";
import { classifyWallet } from "@/lib/providers/valuation";
import { verifySnapshot } from "@/lib/providers/verify";
import { microToNumber } from "@/lib/decimal";
import { isAdmin, sameOrigin, throttle } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface Context {
  params: Promise<{ network: string; address: string }>;
}

async function parse(params: Context["params"]) {
  const { network, address } = await params;
  const ok = (network === "ethereum" || network === "bsc") && isEvmAddress(address);
  return ok ? { network: network as NetworkId, address } : null;
}

async function detail(network: NetworkId, address: string) {
  const balance = await db.execute(sql`
    select id, native_symbol as "nativeSymbol", native_quantity as "nativeQuantity", case when valuation_version>=4 then native_usd::float else null end as "nativeUsd",
      valuation_version as "pricingModel",
      case when valuation_version>=4 then total_usd::float else null end as "totalUsd",
      total_usd::float as "historicalUsd", unverified_usd::float as "unverifiedUsd", explorer_priced as "explorerPriced", priced_count as "pricedCount",
      unpriced_count as "unpricedCount", excluded_count as "excludedCount", provider, complete,
      incomplete_reasons as "incompleteReasons", fetched_at as "fetchedAt", is_contract as "isContract"
    from wallet_balances where network_id = ${network} and lower(address) = ${address.toLowerCase()}
      and valuation_version >= 2 order by fetched_at desc, valuation_version desc limit 1`);
  if (!balance.rows[0]) return null;
  const assets = await db.execute(sql`
    select id, asset_type as "assetType", token_address as "tokenAddress",
      coalesce((select t.symbol from scanned_tokens t where symbol = 'UNKNOWN' and t.verified
        and t.network_id = wallet_assets.network_id and lower(t.token_address) = lower(wallet_assets.token_address)), symbol) as symbol,
      name, quantity,
      case when (select valuation_version from wallet_balances where id=wallet_assets.balance_id)>=4 then usd_price::float else null end as "usdPrice",
      case when (select valuation_version from wallet_balances where id=wallet_assets.balance_id)>=4 then usd_value::float else null end as "usdValue",
      usd_value::float as "historicalUsdValue", indicative_usd::float as "indicativeUsd",
      excluded, exclusion_reason as "exclusionReason", verification, price_provider as "priceProvider", price_confidence as "priceConfidence",
      price_fetched_at as "priceFetchedAt"
    from wallet_assets where balance_id = ${balance.rows[0].id}
    order by usd_value desc nulls last, indicative_usd desc nulls last, wallet_assets.symbol`);
  return { balance: balance.rows[0], assets: assets.rows, explorerUrl: NETWORK_MAP[network].explorerAddress.replace("{address}", address) };
}

export async function GET(_request: Request, { params }: Context) {
  const target = await parse(params);
  if (!target) return apiError("Unsupported network or address", 400, "INVALID_ADDRESS");
  try {
    await ensureSeeded();
    const found = await detail(target.network, target.address);
    return found ? json(found) : apiError("No verified snapshot yet. Use Refresh to verify now.", 404, "WALLET_NOT_FOUND");
  } catch (error) {
    return errorFromUnknown(error);
  }
}

/** Live read-only verification. Stored as a manual session, not as a scan. */
export async function POST(request: Request, { params }: Context) {
  const target = await parse(params);
  if (!target) return apiError("Unsupported network or address", 400, "INVALID_ADDRESS");
  try {
    await ensureSeeded();
    if (!sameOrigin(request)) return apiError("Cross-origin request rejected.", 403, "FORBIDDEN");
    if (!(await isAdmin(request))) {
      // Visitors may only re-check wallets the scanner found: this is not a free lookup proxy.
      const known = await db.execute(sql`select 1 from discovered_wallets
        where network_id = ${target.network} and normalized_address = ${target.address.toLowerCase()}`);
      if (!known.rows.length) return apiError("Only discovered wallets can be re-verified.", 403, "FORBIDDEN");
      if (!(await throttle("verify", request, 5, 30, 600))) return apiError("Too many re-checks. Try again in a few minutes.", 429, "THROTTLED");
    }
    const snapshot = await verifySnapshot(await getWalletSnapshot(target.network, target.address, "auto", {}), {});
    const session = await createScanSession(DEFAULT_SCAN_CONFIG, "manual");
    const verdict = classifyWallet({
      verifiedUsd: microToNumber(snapshot.totalUsdMicro),
      unverifiedUsd: microToNumber(snapshot.unverifiedUsdMicro),
      truncated: Boolean(snapshot.truncated),
      deferred: snapshot.deferredUntil !== null,
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    });
    await saveSnapshot(session.id, await getOrCreateWallet(target.network, target.address), snapshot, verdict);
    return json(await detail(target.network, target.address));
  } catch (error) {
    logApiError("wallet:refresh", error);
    return errorFromUnknown(error);
  }
}
