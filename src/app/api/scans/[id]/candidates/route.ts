import { sql } from "drizzle-orm";
import { db } from "@/db";
import { apiError, errorFromUnknown, json, pagination } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Why candidates were excluded, not verified, or are still waiting. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return apiError("Invalid scan id", 404, "NOT_FOUND");
  try {
    const { page, pageSize, offset } = pagination(request, 15);
    const view = new URL(request.url).searchParams.get("view") ?? "all";
    const where =
      view === "waiting"
        ? sql`and status in ('queued','processing')`
        : view === "all"
          ? sql`and (outcome is not null or reason is not null)`
          : sql`and outcome = ${view}`;
    const rows = await db.execute(sql`
      select address, network_id as "networkId", method, status, outcome, reason, total_usd::float as "totalUsd", attempts
      from candidate_queue where session_id = ${id} ${where} order by priority, id limit ${pageSize} offset ${offset}`);
    const total = await db.execute(sql`select count(*)::int as n from candidate_queue where session_id = ${id} ${where}`);
    const count = Number(total.rows[0].n);
    return json({ rows: rows.rows, pagination: { page, total: count, totalPages: Math.max(1, Math.ceil(count / pageSize)) } });
  } catch (error) {
    return errorFromUnknown(error);
  }
}
