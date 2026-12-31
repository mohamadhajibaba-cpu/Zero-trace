-- Release 1: additive migration for existing installations. Never deletes history.
ALTER TABLE wallet_balances ADD COLUMN IF NOT EXISTS model text NOT NULL DEFAULT 'v4';
ALTER TABLE wallet_balances ADD COLUMN IF NOT EXISTS explorer_priced integer NOT NULL DEFAULT 0;
ALTER TABLE wallet_balances ADD COLUMN IF NOT EXISTS unverified_usd numeric(38,6);
ALTER TABLE wallet_balances ADD COLUMN IF NOT EXISTS complete boolean NOT NULL DEFAULT false;
ALTER TABLE wallet_balances ADD COLUMN IF NOT EXISTS incomplete_reasons jsonb;
ALTER TABLE wallet_balances ADD COLUMN IF NOT EXISTS valuation_version integer NOT NULL DEFAULT 4;
ALTER TABLE wallet_balances ALTER COLUMN valuation_version SET DEFAULT 4;
ALTER TABLE wallet_assets ADD COLUMN IF NOT EXISTS raw_balance text;
ALTER TABLE wallet_assets ADD COLUMN IF NOT EXISTS price_confidence text;
ALTER TABLE wallet_assets ADD COLUMN IF NOT EXISTS indicative_usd numeric(38,6);
ALTER TABLE price_cache ADD COLUMN IF NOT EXISTS volume_usd numeric(38,6);
-- Preserve old snapshots: only the old unique index is removed; a nonunique index replaces it.
DROP INDEX IF EXISTS wallet_balances_wallet_session_idx;
CREATE INDEX IF NOT EXISTS wallet_balances_wallet_session_idx ON wallet_balances(wallet_id, session_id);
CREATE INDEX IF NOT EXISTS wallet_balances_version_fetched_idx ON wallet_balances(valuation_version, fetched_at DESC);
CREATE INDEX IF NOT EXISTS candidate_queue_lease_idx ON candidate_queue(session_id, lease_expires_at);
CREATE INDEX IF NOT EXISTS api_usage_scan_idx ON api_usage(scan_session_id, created_at DESC);
-- Old valuations remain readable, but are not current verified data.
UPDATE wallet_balances SET model='legacy' WHERE valuation_version < 4 AND model='v4';
UPDATE scan_results SET exclusion_reason='Legacy valuation; re-verify before treating as current' WHERE balance_id IN (SELECT id FROM wallet_balances WHERE valuation_version < 4);
