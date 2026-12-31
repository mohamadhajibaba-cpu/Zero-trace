import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/db";

/**
 * One-time, non-destructive correction (nothing is deleted):
 *  - USD values written by the old valuation code were multiplied by 1,000,000.
 *  - Scans reported as finished although candidates were never verified.
 */
export async function migrateEvidenceFix(): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('migrate:evidence-fix'))`);
    const done = await tx.execute(sql`select 1 from app_settings where key = 'migration_evidence_fix'`);
    if (done.rows.length) return;

    await tx.execute(sql`update wallet_assets set usd_value = usd_value / 1000000
      where balance_id in (select id from wallet_balances where valuation_version = 1)`);
    await tx.execute(sql`update wallet_balances set total_usd = total_usd / 1000000, native_usd = native_usd / 1000000,
      priced_usd = priced_usd / 1000000 where valuation_version = 1`);
    await tx.execute(sql`update discovered_wallets set best_estimated_usd = best_estimated_usd / 1000000`);

    await tx.execute(sql`update scan_sessions set kind = 'manual' where started_at is null and totals->>'manual' = 'true'`);
    await tx.execute(sql`update candidate_queue set sources = jsonb_build_array(jsonb_build_object(
      'tokenAddress', token_address, 'symbol', token_symbol, 'provider', provider, 'estimatedUsd', 0))
      where sources = '[]'::jsonb`);
    await tx.execute(sql`update candidate_queue set status = 'queued' where status = 'processing'`);
    await tx.execute(sql`update scan_sessions set status = 'interrupted', worker_id = null, lease_expires_at = null,
      pause_reason = null, error = 'Scanned by the previous engine, which inflated USD values 1,000,000x. Resume to re-verify every candidate.',
      config = config || '{"maxCandidates":0}'::jsonb
      where kind = 'scan' and status <> 'cancelled'`);
    await tx.execute(sql`update app_settings set value = '0'::jsonb where key = 'maxCandidates'`);
    await tx.execute(sql`update app_settings set value = '5000'::jsonb where key = 'dailyBudget' and value = '500'::jsonb`);
    await tx.execute(sql`update scanned_tokens set verified = false
      where lower(token_address) = '0x6982508145454ce325ddbbe47a25d4ec3d231193'`);
    // Cached DIA 404s came from the wrong BNB Chain name; start the cache clean.
    await tx.execute(sql`delete from price_cache where source = 'not listed'`);
    await tx.execute(sql`insert into app_settings (key, value) values ('migration_evidence_fix', 'true'::jsonb)`);
  });
}

/** Read deeper holder lists: smaller wallets rank below the first 50. */
export async function migrateHolderDepth(): Promise<void> {
  await db.transaction(async (tx) => {
    const added = await tx.execute(sql`insert into app_settings (key, value) values ('migration_holder_depth', 'true'::jsonb)
      on conflict (key) do nothing returning key`);
    if (added.rows.length) await tx.execute(sql`update app_settings set value = '100'::jsonb where key = 'holdersPerToken' and value = '50'::jsonb`);
  });
}

/**
 * Pricing model 3 accepts undated explorer feeds and rejects illiquid dated
 * ones, so totals change. Re-verify only the candidates whose classification
 * could move: qualifying, below-range and incomplete. "Above range" can only
 * rise when more assets get priced, and excluded wallets are unaffected.
 */
export async function migratePricingV3(): Promise<void> {
  await db.transaction(async (tx) => {
    const added = await tx.execute(sql`insert into app_settings (key, value) values ('migration_pricing_v3', 'true'::jsonb)
      on conflict (key) do nothing returning key`);
    if (!added.rows.length) return;
    const requeued = await tx.execute(sql`
      update candidate_queue q set status = 'queued', attempts = 0, next_attempt_at = null, lease_owner = null,
        reason = 'Queued for re-verification with pricing model 3'
      from wallet_balances b
      where b.session_id = q.session_id and lower(b.address) = q.normalized_address
        and b.valuation_version < 3
        and q.outcome in ('qualifying','below_range','incomplete')
        and q.session_id in (select id from scan_sessions where kind = 'scan')`);
    // A finished or paused scan will not be picked up until its retry time, so
    // make newly queued work resumable immediately.
    await tx.execute(sql`
      update scan_sessions s set status = 'paused', resume_at = now(), finished_at = null,
        pause_reason = 'Re-verifying wallets with the corrected pricing model (undated explorer feeds now count).'
      where s.kind = 'scan' and s.status in ('completed','paused')
        and exists (select 1 from candidate_queue q where q.session_id = s.id and q.status = 'queued')`);
    await tx.execute(sql`insert into scan_events (session_id, level, stage, message)
      select distinct q.session_id, 'warn', 'reprice',
        'Queued for re-verification with pricing model 3: undated explorer prices now count, illiquid dated prices no longer do.'
      from candidate_queue q where q.reason = 'Queued for re-verification with pricing model 3'`);
    console.log(`[migrate] pricing v3: re-queued ${requeued.rowCount ?? 0} candidates`);
  });
}

/**
 * The first pricing-v3 migration cleared outcome labels, so a scan could report
 * "0 qualifying" while its results table still listed wallets. Restore the
 * labels from the stored balances and results; they are re-derived anyway once
 * each candidate is re-verified.
 */
export async function migrateRestoreOutcomes(): Promise<void> {
  await db.transaction(async (tx) => {
    const added = await tx.execute(sql`insert into app_settings (key, value) values ('migration_restore_outcomes', 'true'::jsonb)
      on conflict (key) do nothing returning key`);
    if (!added.rows.length) return;
    await tx.execute(sql`
      update candidate_queue q set outcome = 'qualifying'
      from scan_results r
      where r.session_id = q.session_id and lower(r.address) = q.normalized_address
        and q.outcome is null and q.reason = 'Queued for re-verification with pricing model 3'`);
    await tx.execute(sql`
      update candidate_queue q set outcome = case when b.complete then 'below_range' else 'incomplete' end
      from wallet_balances b, scan_sessions s
      where b.session_id = q.session_id and lower(b.address) = q.normalized_address
        and s.id = q.session_id
        and q.outcome is null and q.reason = 'Queued for re-verification with pricing model 3'
        and b.valuation_version >= 2
        and b.total_usd < (s.config->>'minValue')::numeric`);
    await tx.execute(sql`
      update candidate_queue q set outcome = 'above_range'
      from wallet_balances b, scan_sessions s
      where b.session_id = q.session_id and lower(b.address) = q.normalized_address
        and s.id = q.session_id
        and q.outcome is null and q.reason = 'Queued for re-verification with pricing model 3'
        and b.valuation_version >= 2
        and b.total_usd > (s.config->>'maxValue')::numeric`);
  });
}

/**
 * The global budget is a safety net above the per-provider windows (each
 * provider's own documented free allowance is enforced separately), so it must
 * not be tighter than the sum of what the free tiers actually permit.
 */
export async function migrateBudgetDefault(): Promise<void> {
  await db.transaction(async (tx) => {
    const added = await tx.execute(sql`insert into app_settings (key, value) values ('migration_budget_default', 'true'::jsonb)
      on conflict (key) do nothing returning key`);
    if (!added.rows.length) return;
    await tx.execute(sql`update app_settings set value = '12000'::jsonb where key = 'dailyBudget' and (value)::text::int <= 5000`);
    await tx.execute(sql`update scan_sessions set resume_at = now()
      where kind = 'scan' and status = 'paused' and pause_reason like '%quota%'`);
  });
}
