import { sql } from "drizzle-orm";
import { db } from "@/db";
import { deleteScanSession } from "@/lib/db/queries";
import { ensureSeeded } from "@/lib/db/seed";
import { apiError, errorFromUnknown, json, logApiError, readBody } from "@/lib/api";
import { scanStats } from "@/lib/engine/store";
import { cancelScan, ownsScan, resumeScan, tick } from "@/lib/engine/worker";
import { isAdmin, requireAdmin, sameOrigin } from "@/lib/auth";
import { displayStatus } from "@/lib/engine/display";
import { redact } from "@/lib/redact";
import { getDailyBudget } from "@/lib/providers/http";
import { listPauses } from "@/lib/providers/limiter";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface Context {
  params: Promise<{ id: string }>;
}

async function load(id: number) {
  const result = await db.execute(sql`
    select id, status, config, progress, error, pause_reason as "pauseReason", resume_at as "resumeAt",
      created_at as "createdAt", started_at as "startedAt", finished_at as "finishedAt", updated_at as "updatedAt",
      heartbeat_at as "heartbeatAt", lease_expires_at as "leaseExpiresAt"
    from scan_sessions where id = ${id} and kind = 'scan'`);
  return result.rows[0] ?? null;
}

export async function GET(_request: Request, { params }: Context) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return apiError("Invalid scan id", 404, "NOT_FOUND");
  try {
    await ensureSeeded();
    const session = await load(id);
    if (!session) return apiError("Scan not found", 404, "NOT_FOUND");
    const limit = Number((session.config as { maxResults?: number }).maxResults ?? 10);
    // Highest verified value first: the top N, not the first N discovered.
    const results = await db.execute(sql`
      select case when b.valuation_version>=4 then row_number() over (partition by (b.valuation_version>=4) order by r.total_usd desc, r.id)::int else null end as rank,
        b.valuation_version<4 as legacy, r.total_usd::float as "historicalUsd", r.address, r.network_id as "networkId",
        case when b.valuation_version>=4 then r.total_usd::float else null end as "totalUsd", r.native_symbol as "nativeSymbol", r.native_quantity as "nativeQuantity",
        r.priced_count as "verifiedAssets", r.unpriced_count as "unpricedAssets", r.token_count as "assetCount",
        b.explorer_priced as "explorerPriced", b.unverified_usd::float as "unverifiedUsd", b.valuation_version as "pricingModel",
        r.provider, r.checked_at as "checkedAt", b.complete, q.method, q.sources
      from scan_results r
      join wallet_balances b on b.id = r.balance_id and b.valuation_version >= 2
      left join candidate_queue q on q.session_id = r.session_id and q.network_id = r.network_id
        and q.normalized_address = lower(r.address)
      where r.session_id = ${id} and (r.qualifying or b.valuation_version<4) order by (b.valuation_version>=4) desc, r.total_usd desc, r.id limit 1000`);
    const [stats, pauses, budget, today] = await Promise.all([
      scanStats([id]),
      listPauses(),
      getDailyBudget(),
      db.execute(sql`select count(*)::int as n from api_usage where created_at > now() - interval '24 hours'`),
    ]);
    return json({
      session: { ...session, id, status: displayStatus(session as { status?: unknown; leaseExpiresAt?: unknown }), stats: stats.get(id) },
      results: [...results.rows.filter(r => !r.legacy).slice(0, limit), ...results.rows.filter(r => r.legacy).slice(0, limit)],
      pauses,
      budget: { daily: budget, usedToday: Number(today.rows[0].n) },
      serverTime: new Date().toISOString(),
    });
  } catch (error) {
    logApiError(`scans:${id}`, error);
    return errorFromUnknown(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return apiError("Invalid scan id", 404, "NOT_FOUND");
  try {
    await ensureSeeded();
    const action = String((await readBody(request)).action ?? "");
    if (action !== "cancel" && action !== "resume" && action !== "step") return apiError("Action must be cancel, resume or step", 400);
    const allowed = sameOrigin(request) && ((await isAdmin(request)) || (await ownsScan(id, request.headers.get("x-scan-token"))));
    if (!allowed) return apiError("Only the browser that started this scan, or an administrator, can do that.", 403, "FORBIDDEN");
    // "step" processes queued work only while the requester's page is open (no scheduler needed).
    if (action === "step") {
      await tick(Date.now() + 6000);
      return json({ ok: true, sessionId: id });
    }
    await (action === "cancel" ? cancelScan(id) : resumeScan(id));
    return json({ ok: true, sessionId: id });
  } catch (error) {
    logApiError(`scans:${id}:action`, error);
    const message = error instanceof Error && !error.message.startsWith("Failed query") ? redact(error.message) : "Action failed";
    return apiError(message, 409, "ACTION_FAILED");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const id = Number((await params).id);
  try {
    const session = await load(id);
    if (!session) return apiError("Scan not found", 404, "NOT_FOUND");
    if (["running", "queued"].includes(String(session.status))) return apiError("Cancel the scan first.", 409, "SCAN_RUNNING");
    await deleteScanSession(id);
    return json({ ok: true });
  } catch (error) {
    logApiError(`scans:${id}:delete`, error);
    return errorFromUnknown(error);
  }
}
