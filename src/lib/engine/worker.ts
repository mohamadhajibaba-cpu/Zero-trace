import "server-only";

import { randomBytes, randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { ScanConfig } from "@/lib/config";
import { ensureSeeded } from "@/lib/db/seed";
import { sha256 } from "@/lib/auth";
import { logScanEvent } from "@/lib/db/queries";
import { runSession } from "./discovery";
import { claimSession, heartbeat, releaseCandidates } from "./store";

/**
 * Durable worker. State lives in PostgreSQL; this loop only holds a lease. If
 * the process dies, the lease expires and any instance picks the job up again.
 */

interface WorkerState {
  id: string;
  busy: boolean;
  controller: AbortController | null;
  sessionId: number | null;
  timer: NodeJS.Timeout | null;
  cleanedAt: number;
}

const globalState = globalThis as typeof globalThis & { __scanWorker?: WorkerState };
const state: WorkerState = (globalState.__scanWorker ??= {
  id: `${process.pid}-${randomUUID().slice(0, 8)}`,
  busy: false,
  controller: null,
  sessionId: null,
  timer: null,
  cleanedAt: 0,
});

export async function tick(deadline = Infinity): Promise<boolean> {
  if (state.busy) return false;
  state.busy = true;
  let beat: NodeJS.Timeout | null = null;
  try {
    await ensureSeeded();
    if (Date.now() - state.cleanedAt > 3_600_000) {
      state.cleanedAt = Date.now();
      await db.execute(sql`delete from rate_reservations where at < now() - interval '31 days'`);
    }
    const sessionId = await claimSession(state.id);
    if (sessionId === null) return true;
    const controller = new AbortController();
    state.controller = controller;
    state.sessionId = sessionId;
    beat = setInterval(() => {
      heartbeat(sessionId, state.id)
        .then((alive) => !alive && controller.abort())
        .catch(() => {});
    }, 5_000);
    const run = runSession(sessionId, state.id, controller.signal, deadline);
    if (!Number.isFinite(deadline)) await run;
    else {
      // Serverless hosts kill long requests (502): stop just after the budget and requeue.
      let cutoff: NodeJS.Timeout | undefined;
      const timedOut = await Promise.race([
        run.then(() => false),
        new Promise<boolean>((resolve) => { cutoff = setTimeout(() => resolve(true), Math.max(0, deadline + 1500 - Date.now())); }),
      ]);
      clearTimeout(cutoff);
      if (timedOut) {
        controller.abort();
        void run.catch(() => {});
        await releaseCandidates(sessionId, state.id);
        await db.execute(sql`update scan_sessions set status = 'queued', worker_id = null, lease_expires_at = null, updated_at = now()
          where id = ${sessionId} and worker_id = ${state.id} and status = 'running'`);
      }
    }
  } catch (error) {
    console.error("[worker]", error instanceof Error ? error.message : error);
  } finally {
    if (beat) clearInterval(beat);
    state.controller = null;
    state.sessionId = null;
    state.busy = false;
  }
  return true;
}

export function startWorker(): void {
  if (state.timer || process.env.WORKER_MODE === "scheduler") return;
  state.timer = setInterval(() => void tick(), 4_000);
  state.timer.unref?.();
  void tick();
}

/** Create a scan. An identical active scan is returned instead of queuing a duplicate. */
export async function startScan(config: ScanConfig): Promise<{ id: number; duplicate: boolean; controlToken: string | null }> {
  await ensureSeeded();
  const controlToken = randomBytes(24).toString("hex");
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('scan:create'))`);
    const active = await tx.execute(sql`select id, config from scan_sessions
      where kind = 'scan' and status in ('queued','running','paused') order by id`);
    const key = (c: ScanConfig) => JSON.stringify([c.minValue, c.maxValue, c.maxResults, [...c.networks].sort(), c.maxCandidates, c.tokensPerNetwork, c.holdersPerToken]);
    const same = active.rows.find((row) => key(row.config as ScanConfig) === key(config));
    if (same) return { id: Number(same.id), duplicate: true, controlToken: null };
    if (active.rows.length >= 3) throw new ScanLimitError("Three scans are already active or paused; they share one API quota.");
    const inserted = await tx.execute(sql`insert into scan_sessions (status, config, progress, control_token_hash)
      values ('queued', ${JSON.stringify(config)}::jsonb, '{}'::jsonb, ${sha256(controlToken)}) returning id`);
    return { id: Number(inserted.rows[0].id), duplicate: false, controlToken };
  });
  if (process.env.WORKER_MODE !== "scheduler") { startWorker(); void tick(); }
  return result;
}

export class ScanLimitError extends Error {}

/** True when the token belongs to the browser that started this scan. */
export async function ownsScan(sessionId: number, token: string | null): Promise<boolean> {
  if (!token) return false;
  const found = await db.execute(sql`select 1 from scan_sessions where id = ${sessionId} and control_token_hash = ${sha256(token)}`);
  return found.rows.length > 0;
}

export async function cancelScan(sessionId: number): Promise<void> {
  const result = await db.execute(sql`
    update scan_sessions set status = 'cancelled', worker_id = null, lease_expires_at = null, resume_at = null,
      finished_at = now(), updated_at = now()
    where id = ${sessionId} and status in ('queued','running','paused','interrupted') returning id`);
  if (!result.rows.length) throw new Error("This scan is not active.");
  if (state.sessionId === sessionId) state.controller?.abort();
  await releaseCandidates(sessionId);
  const left = await db.execute(sql`select count(*)::int as n from candidate_queue where session_id = ${sessionId} and status in ('queued','processing')`);
  await logScanEvent(sessionId, "warn", "cancel", `Cancelled with ${Number(left.rows[0].n)} candidates still queued. Nothing was discarded; resume to continue.`);
}

export async function resumeScan(sessionId: number): Promise<void> {
  await db.transaction(async (tx) => {
    // Same lock and cap as startScan, so resuming cannot exceed three active scans.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('scan:create'))`);
    const others = await tx.execute(sql`select 1 from scan_sessions where kind = 'scan' and status in ('queued','running','paused') and id <> ${sessionId}`);
    if (others.rows.length >= 3) throw new ScanLimitError("Three scans are already active or paused. Cancel one before resuming.");
    const found = await tx.execute(sql`select status, progress, config, pause_reason from scan_sessions where id = ${sessionId} for update`);
    const session = found.rows[0];
    if (!session) throw new Error("Scan not found");
    const status = String(session.status);
    const unverified = await tx.execute(sql`select 1 from candidate_queue where session_id = ${sessionId} and outcome in ('unverified','incomplete') limit 1`);
    const legacy = await tx.execute(sql`select 1 from wallet_balances where session_id=${sessionId} and valuation_version<4 limit 1`);
    const allowed = ["paused", "interrupted", "cancelled", "failed"].includes(status) || (status === "completed" && (unverified.rows.length > 0 || legacy.rows.length > 0));
    if (!allowed) throw new Error(`A ${status} scan cannot be resumed.`);

    // Scans from the previous engine have no checkpoint: rebuild it so finished
    // token lists are not fetched again.
    const progress = (session.progress ?? {}) as { processedTokens?: string[]; candidatesDiscovered?: number };
    if (progress.processedTokens) {
      await tx.execute(sql`insert into scan_checkpoints (session_id, stage, payload)
        values (${sessionId}, 'discovery', ${JSON.stringify({ done: progress.processedTokens, records: progress.candidatesDiscovered ?? 0, transfers: true })}::jsonb)
        on conflict (session_id, stage) do nothing`);
    }
    // Retry unresolved rows, and re-verify rows valued by the old code.
    await tx.execute(sql`update candidate_queue set status = 'queued', outcome = case when status='failed' then null else outcome end, attempts = 0, next_attempt_at = null, lease_owner = null
      where session_id = ${sessionId} and (status = 'queued' or status = 'failed' or status = 'processing' or (status = 'processed' and outcome = 'incomplete') or (status='processed' and exists (select 1 from wallet_balances b where b.session_id=${sessionId} and b.valuation_version<4 and lower(b.address)=candidate_queue.normalized_address and not exists (select 1 from wallet_balances v4 where v4.session_id=${sessionId} and v4.valuation_version>=4 and lower(v4.address)=candidate_queue.normalized_address))))`);
    const limited = String(session.pause_reason ?? "").startsWith("Candidate limit") || progress.processedTokens !== undefined;
    await tx.execute(sql`update scan_sessions set status = 'queued', resume_at = null, pause_reason = null, error = null,
      finished_at = null, progress = '{"stage":"processing","message":"Queued to resume","discoverySources":[]}'::jsonb,
      config = ${limited ? sql`config || '{"maxCandidates":0}'::jsonb` : sql`config`}, updated_at = now()
      where id = ${sessionId}`);
  });
  if (process.env.WORKER_MODE !== "scheduler") { startWorker(); void tick(); }
}
