import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/db";

/** Durable job + candidate state. All claiming is atomic (FOR UPDATE SKIP LOCKED). */

export const LEASE_SECONDS = 60;

export interface Candidate {
  id: number;
  networkId: string;
  address: string;
  method: string;
  attempts: number;
  sources: Array<{ tokenAddress: string; symbol: string; provider: string; estimatedUsd: number }>;
}

/**
 * Claim one runnable session: queued, due to resume, or abandoned (expired lease).
 *
 * A quota pause stores a retry time, but the cooldown may already be over (or a
 * migration may have queued new work). Rather than idle until that timestamp, a
 * paused scan is also claimable when nothing is actually blocking it any more:
 * no provider cooldown is active and the daily budget is not exhausted.
 */
export async function claimSession(workerId: string, kind = "scan"): Promise<number | null> {
  const result = await db.execute(sql`
    update scan_sessions set status = 'running', worker_id = ${workerId}, resume_at = null, pause_reason = null,
      error = null, finished_at = null, started_at = coalesce(started_at, now()), heartbeat_at = now(),
      lease_expires_at = now() + make_interval(secs => ${LEASE_SECONDS}), updated_at = now()
    where id = (
      select s.id from scan_sessions s
      where s.kind = ${kind} and (
          s.status = 'queued'
          or (s.status = 'paused' and s.resume_at <= now())
          or (s.status = 'paused' and s.pause_reason like '%quota%' and s.resume_at is null
              and not exists (select 1 from provider_pauses p where p.paused_until > now() and s.pause_reason ilike '%'||p.provider||'%')
              and (select count(*) from api_usage a where a.created_at > now() - interval '24 hours')
                  < coalesce((select (value)::text::int from app_settings where key = 'dailyBudget'), 12000))
          or (s.status = 'running' and (s.lease_expires_at is null or s.lease_expires_at < now())))
      order by s.id for update skip locked limit 1)
    returning id`);
  return result.rows[0] ? Number(result.rows[0].id) : null;
}

/** Renew leases; false means the job was cancelled or taken over. */
export async function heartbeat(sessionId: number, workerId: string): Promise<boolean> {
  const result = await db.execute(sql`
    update scan_sessions set heartbeat_at = now(), lease_expires_at = now() + make_interval(secs => ${LEASE_SECONDS})
    where id = ${sessionId} and worker_id = ${workerId} and status = 'running' returning id`);
  if (!result.rows.length) return false;
  await db.execute(sql`
    update candidate_queue set lease_expires_at = now() + make_interval(secs => ${LEASE_SECONDS})
    where session_id = ${sessionId} and lease_owner = ${workerId} and status = 'processing'`);
  return true;
}

export async function claimCandidates(sessionId: number, workerId: string, size: number): Promise<Candidate[]> {
  await db.execute(sql`
    update candidate_queue set status = 'queued', lease_owner = null
    where session_id = ${sessionId} and status = 'processing' and (lease_expires_at is null or lease_expires_at < now())`);
  const result = await db.execute(sql`
    update candidate_queue set status = 'processing', lease_owner = ${workerId},
      lease_expires_at = now() + make_interval(secs => ${LEASE_SECONDS})
    where id in (
      select id from candidate_queue
      where session_id = ${sessionId} and status = 'queued' and (next_attempt_at is null or next_attempt_at <= now())
      order by priority, id for update skip locked limit ${size})
    returning id, network_id, address, method, attempts, sources, priority`);
  return result.rows
    .sort((a, b) => Number(a.priority) - Number(b.priority))
    .map((row) => ({
      id: Number(row.id),
      networkId: String(row.network_id),
      address: String(row.address),
      method: String(row.method),
      attempts: Number(row.attempts),
      sources: (row.sources as Candidate["sources"]) ?? [],
    }));
}

/** Return a candidate to the queue without losing it. */
export async function deferCandidate(id: number, retryAt: Date, reason: string, countAttempt: boolean) {
  await db.execute(sql`
    update candidate_queue set status = 'queued', lease_owner = null, next_attempt_at = ${retryAt.toISOString()},
      reason = ${reason.slice(0, 400)}, attempts = attempts + ${countAttempt ? 1 : 0} where id = ${id} and status = 'processing'`);
}

export async function releaseCandidates(sessionId: number, workerId?: string) {
  await db.execute(sql`
    update candidate_queue set status = 'queued', lease_owner = null
    where session_id = ${sessionId} and status = 'processing' and (${workerId ?? null}::text is null or lease_owner = ${workerId ?? null})`);
}

export async function enqueue(
  sessionId: number,
  rows: Array<{ network: string; address: string; method: string; priority: number; source: Candidate["sources"][number] }>,
) {
  for (const row of rows) {
    const source = JSON.stringify([row.source]);
    await db.execute(sql`
      insert into candidate_queue as q (session_id, network_id, address, normalized_address, provider,
        token_address, token_symbol, method, priority, sources)
      values (${sessionId}, ${row.network}, ${row.address}, ${row.address.toLowerCase()}, ${row.source.provider},
        ${row.source.tokenAddress}, ${row.source.symbol}, ${row.method}, ${row.priority}, ${source}::jsonb)
      on conflict (session_id, network_id, normalized_address) do update set
        sources = case when q.sources @> ${JSON.stringify([{ tokenAddress: row.source.tokenAddress }])}::jsonb
          then q.sources else q.sources || ${source}::jsonb end,
        method = case when q.method = 'token-holders' then q.method else excluded.method end,
        priority = least(q.priority, excluded.priority)`);
  }
}

export interface ScanStats {
  holderRecords: number;
  unique: number;
  holderIndexed: number;
  transferDerived: number;
  queued: number;
  processing: number;
  analyzed: number;
  processed: number;
  historicalQualifying: number;
  verified: number;
  incomplete: number;
  unverified: number;
  excluded: number;
  remaining: number;
  qualifying: number;
  aboveRange: number;
  belowRange: number;
  legacy: number;
  /** Already classified once, queued again for re-verification with new pricing. */
  repricing: number;
  unpricedAssets: number;
  requests: number;
}

/** Every funnel number is computed from stored rows, never from in-memory counters. */
export async function scanStats(ids: number[]): Promise<Map<number, ScanStats>> {
  const map = new Map<number, ScanStats>();
  if (!ids.length) return map;
  const list = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const result = await db.execute(sql`
    select s.id,
      coalesce((select (payload->>'records')::int from scan_checkpoints c where c.session_id = s.id and c.stage = 'discovery'),
        (s.progress->>'candidatesDiscovered')::int, 0) as records,
      q.*,
      (select coalesce(sum(unpriced_count), 0)::int from (select distinct on(wallet_id) unpriced_count from wallet_balances where session_id=s.id order by wallet_id,fetched_at desc,id desc) b) as unpriced,
      (select count(*)::int from api_usage a where a.scan_session_id = s.id) as requests
    from scan_sessions s
    left join lateral (
      select count(*)::int as total,
        count(*) filter (where method <> 'transfer-derived')::int as holders,
        count(*) filter (where status = 'queued')::int as queued,
        count(*) filter (where status = 'processing')::int as processing,
        count(*) filter (where status = 'failed')::int as failed,
        (select count(*)::int from scan_results r join wallet_balances b on b.id=r.balance_id where r.session_id=s.id and b.valuation_version<4) as historical,
        count(*) filter (where status in ('processed','failed') and outcome in ('qualifying','above_range','below_range','incomplete'))::int as analyzed,
        count(*) filter (where status = 'processed' and outcome in ('qualifying','above_range','below_range') and exists (select 1 from wallet_balances b where b.session_id=s.id and b.valuation_version>=4 and lower(b.address)=q.normalized_address))::int as verified,
        count(*) filter (where status = 'processed' and outcome = 'incomplete')::int as incomplete,
        count(*) filter (where outcome = 'unverified')::int as unverified,
        count(*) filter (where status = 'processed' and outcome = 'excluded')::int as excluded,
        count(*) filter (where status = 'processed' and outcome = 'qualifying' and exists (select 1 from wallet_balances b where b.session_id = s.id and b.valuation_version >= 4 and lower(b.address) = q.normalized_address))::int as qualifying,
        count(*) filter (where status = 'processed')::int as processed,
        count(*) filter (where status = 'processed' and outcome = 'above_range')::int as above,
        count(*) filter (where status = 'processed' and outcome = 'below_range')::int as below,
        count(*) filter (where status in ('processed','failed') and outcome is null)::int as legacy,
        count(*) filter (where status = 'queued' and outcome is not null)::int as repricing
      from candidate_queue q where q.session_id = s.id) q on true
    where s.id in (${list})`);
  for (const r of result.rows) {
    const n = (key: string) => Number(r[key] ?? 0);
    map.set(n("id"), {
      holderRecords: n("records"),
      unique: n("total"),
      holderIndexed: n("holders"),
      transferDerived: n("total") - n("holders"),
      queued: n("queued"),
      processing: n("processing"),
      analyzed: n("analyzed"),
      verified: n("verified"),
      incomplete: n("incomplete"),
      unverified: n("unverified"),
      excluded: n("excluded"),
      // Legacy rows were valued by the old, wrong code and must be re-checked.
      remaining: n("queued") + n("processing") + n("legacy") + n("failed"),
      qualifying: n("qualifying"),
      processed: n("processed"),
      historicalQualifying: n("historical"),
      aboveRange: n("above"),
      belowRange: n("below"),
      legacy: n("legacy"),
      repricing: n("repricing"),
      unpricedAssets: n("unpriced"),
      requests: n("requests"),
    });
  }
  return map;
}
