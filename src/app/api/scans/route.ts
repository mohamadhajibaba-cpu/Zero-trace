import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { ScanConfig } from "@/lib/config";
import { ensureSeeded } from "@/lib/db/seed";
import { apiError, errorFromUnknown, json, logApiError, readBody, pagination } from "@/lib/api";
import { normalizeScanConfig } from "@/lib/engine/discovery";
import { scanStats } from "@/lib/engine/store";
import { ScanLimitError, startScan } from "@/lib/engine/worker";
import { displayStatus } from "@/lib/engine/display";
import { isAdmin, sameOrigin, throttle } from "@/lib/auth";
import { getAppSettings } from "@/lib/db/queries";
import { configureAdapters } from "@/lib/providers";
import { discoverySources } from "@/lib/providers/discovery";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const { page, pageSize, offset } = pagination(request, 20);
    const status = new URL(request.url).searchParams.get("status");
    const filter = status ? sql`and status = ${status}` : sql``;
    const rows = await db.execute(sql`
      select id, status, config, progress, error, pause_reason as "pauseReason", resume_at as "resumeAt",
        created_at as "createdAt", started_at as "startedAt", finished_at as "finishedAt", updated_at as "updatedAt",
        lease_expires_at as "leaseExpiresAt"
      from scan_sessions where kind = 'scan' ${filter} order by id desc limit ${pageSize} offset ${offset}`);
    const total = await db.execute(sql`select count(*)::int as n from scan_sessions where kind = 'scan' ${filter}`);
    const stats = await scanStats(rows.rows.map((row) => Number(row.id)));
    const count = Number(total.rows[0].n);
    return json({
      sessions: rows.rows.map((row) => ({
        ...row,
        id: Number(row.id),
        status: displayStatus(row as { status?: unknown; leaseExpiresAt?: unknown }),
        stats: stats.get(Number(row.id)),
      })),
      pagination: { page, pageSize, total: count, totalPages: Math.max(1, Math.ceil(count / pageSize)) },
    });
  } catch (error) {
    logApiError("scans:list", error);
    return errorFromUnknown(error);
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    await configureAdapters();
    const [admin, settings, body] = await Promise.all([isAdmin(request), getAppSettings(), readBody(request)]);
    if (!sameOrigin(request)) return apiError("Cross-origin request rejected.", 403, "FORBIDDEN");
    if (!admin && !settings.publicScans) return apiError("Public scanning is turned off by the administrator.", 403, "DISABLED");
    // Visitors choose the range and networks; quota-heavy depth settings belong to the administrator.
    const config = normalizeScanConfig({
      ...(body as Partial<ScanConfig>),
      tokensPerNetwork: settings.tokensPerNetwork,
      holdersPerToken: settings.holdersPerToken,
      balanceProvider: "auto",
      excludeContracts: true,
      excludeKnownEntities: true,
    });
    if (config.maxValue <= config.minValue) return apiError("Maximum value must be greater than minimum.", 400, "INVALID_RANGE");
    if (!config.networks.length) return apiError("Select at least one network.", 400, "NO_NETWORKS");
    for (const network of config.networks) {
      if (!(await discoverySources(network)).length) {
        return apiError(`No holder-index source is configured for ${network}. Add a free Ethplorer key.`, 400, "NOT_CONFIGURED");
      }
    }
    if (!admin && !(await throttle("scan", request, 3, 100, 3600))) {
      return apiError("Scan limit reached (3 per hour). Please try again later.", 429, "THROTTLED");
    }
    const started = await startScan(config);
    return json({ ok: true, sessionId: started.id, duplicate: started.duplicate, controlToken: started.controlToken }, 202);
  } catch (error) {
    if (error instanceof ScanLimitError) return apiError(error.message, 409, "TOO_MANY_SCANS");
    logApiError("scans:start", error);
    return errorFromUnknown(error);
  }
}
