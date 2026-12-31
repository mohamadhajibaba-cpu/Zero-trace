import { requireAdmin } from "@/lib/auth";
import { db } from "@/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { scannedTokens } from "@/db/schema";
import {
  NETWORK_MAP,
  isEvmAddress,
  type NetworkId,
} from "@/lib/config";
import { ensureSeeded } from "@/lib/db/seed";
import { apiError, errorFromUnknown, json, logApiError, readBody } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    await db.execute(sql`select 1`);
    await ensureSeeded();
    const url = new URL(request.url);
    const network = url.searchParams.get("network");
    const rows = network
      ? await db
          .select()
          .from(scannedTokens)
          .where(
            and(
              eq(scannedTokens.networkId, network),
              eq(scannedTokens.verified, true),
            ),
          )
          .orderBy(asc(scannedTokens.priority), asc(scannedTokens.id))
      : await db.select().from(scannedTokens).orderBy(asc(scannedTokens.networkId), asc(scannedTokens.priority));
    return json({ tokens: rows });
  } catch (error) {
    logApiError("tokens:get", error);
    return errorFromUnknown(error);
  }
}

export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    await db.execute(sql`select 1`);
    await ensureSeeded();
    const body = await readBody(request);
    const network = NETWORK_MAP[String(body.network ?? "") as NetworkId];
    if (!network) return apiError("Unknown network", 400, "UNKNOWN_NETWORK");

    const address = String(body.address ?? "").trim();
    if (!isEvmAddress(address)) {
      return apiError("Token contract must be a valid EVM address", 400, "INVALID_ADDRESS");
    }
    const symbol = String(body.symbol ?? "").trim().slice(0, 24);
    if (!symbol) return apiError("Token symbol is required", 400, "MISSING_SYMBOL");
    const name = String(body.name ?? symbol).trim().slice(0, 120);
    const decimals = Number(body.decimals);
    if (!Number.isFinite(decimals) || decimals < 0 || decimals > 36) {
      return apiError("Decimals must be between 0 and 36", 400, "INVALID_DECIMALS");
    }
    const priority = Number.isFinite(Number(body.priority))
      ? Math.max(1, Math.min(1000, Number(body.priority)))
      : 100;

    const [row] = await db
      .insert(scannedTokens)
      .values({
        networkId: network.id,
        tokenAddress: address,
        symbol,
        name,
        decimals: Math.floor(decimals),
        verified: true,
        priority,
        holdersLimit: 50,
      })
      .onConflictDoUpdate({
        target: [scannedTokens.networkId, scannedTokens.tokenAddress],
        set: {
          symbol,
          name,
          decimals: Math.floor(decimals),
          verified: true,
          priority,
          updatedAt: new Date(),
        },
      })
      .returning();

    return json({ ok: true, token: row });
  } catch (error) {
    logApiError("tokens:add", error);
    return errorFromUnknown(error);
  }
}

export async function DELETE(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    await db.execute(sql`select 1`);
    await ensureSeeded();
    const url = new URL(request.url);
    const id = Number(url.searchParams.get("id"));
    if (!Number.isFinite(id)) return apiError("Token id is required", 400, "MISSING_ID");
    const [row] = await db
      .delete(scannedTokens)
      .where(eq(scannedTokens.id, id))
      .returning({ id: scannedTokens.id });
    if (!row) return apiError("Token not found", 404, "NOT_FOUND");
    return json({ ok: true, id: row.id });
  } catch (error) {
    logApiError("tokens:delete", error);
    return errorFromUnknown(error);
  }
}
