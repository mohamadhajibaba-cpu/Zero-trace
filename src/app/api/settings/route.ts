import { requireAdmin } from "@/lib/auth";
import { db } from "@/db";
import { sql } from "drizzle-orm";
import type { AppSettings } from "@/lib/config";
import { ensureSeeded } from "@/lib/db/seed";
import { getAppSettings, saveAppSettings } from "@/lib/db/queries";
import { getDailyBudget } from "@/lib/providers/http";
import { apiError, errorFromUnknown, json, logApiError, readBody } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    await db.execute(sql`select 1`);
    await ensureSeeded();
    const [settings, budget] = await Promise.all([getAppSettings(), getDailyBudget()]);
    return json({ settings, budget });
  } catch (error) {
    logApiError("settings:get", error);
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
    const patch: Partial<AppSettings> = {};

    if (body.dailyBudget !== undefined) {
      const value = Number(body.dailyBudget);
      if (!Number.isFinite(value) || value < 1 || value > 100000) {
        return apiError("Daily budget must be between 1 and 100000", 400, "INVALID_SETTING");
      }
      patch.dailyBudget = Math.floor(value);
    }
    if (body.concurrency !== undefined) {
      const value = Number(body.concurrency);
      if (!Number.isFinite(value) || value < 1 || value > 10) {
        return apiError("Concurrency must be between 1 and 10", 400, "INVALID_SETTING");
      }
      patch.concurrency = Math.floor(value);
    }
    if (body.maxCandidates !== undefined) {
      const value = Number(body.maxCandidates);
      if (!Number.isFinite(value) || value < 0 || value > 5000) {
        return apiError("Max candidates must be 0 (no limit) to 5000", 400, "INVALID_SETTING");
      }
      patch.maxCandidates = Math.floor(value);
    }
    if (body.holdersPerToken !== undefined) {
      const value = Number(body.holdersPerToken);
      if (!Number.isFinite(value) || value < 10 || value > 500) {
        return apiError("Holders per token must be between 10 and 500", 400, "INVALID_SETTING");
      }
      patch.holdersPerToken = Math.floor(value);
    }
    if (body.tokensPerNetwork !== undefined) {
      const value = Number(body.tokensPerNetwork);
      if (!Number.isFinite(value) || value < 1 || value > 20) {
        return apiError("Tokens per network must be between 1 and 20", 400, "INVALID_SETTING");
      }
      patch.tokensPerNetwork = Math.floor(value);
    }
    if (body.balanceProvider !== undefined) {
      if (!["auto", "alchemy", "ethplorer"].includes(String(body.balanceProvider))) {
        return apiError("Invalid balance provider", 400, "INVALID_SETTING");
      }
      patch.balanceProvider = body.balanceProvider as AppSettings["balanceProvider"];
    }
    for (const key of ["excludeContracts", "excludeKnownEntities", "excludeSpam"] as const) {
      if (body[key] !== undefined) {
        if (typeof body[key] !== "boolean") {
          return apiError(`${key} must be a boolean`, 400, "INVALID_SETTING");
        }
        patch[key] = body[key] as boolean;
      }
    }

    if (typeof body.publicScans === "boolean") patch.publicScans = body.publicScans;

    await saveAppSettings(patch);
    if (patch.dailyBudget !== undefined) {
      // Work that was waiting on the old budget can continue now (the limit itself is still enforced).
      await db.execute(sql`update candidate_queue set next_attempt_at = null
        where status = 'queued' and reason like 'Daily API budget%'`);
      await db.execute(sql`update scan_sessions set resume_at = now()
        where status = 'paused' and pause_reason like '%Daily API budget%'`);
    }
    const [settings, budget] = await Promise.all([getAppSettings(), getDailyBudget()]);
    return json({ ok: true, settings, budget, updated: Object.keys(patch) });
  } catch (error) {
    logApiError("settings:save", error);
    return errorFromUnknown(error);
  }
}
