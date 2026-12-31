CREATE TABLE "admin_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"password_fingerprint" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_usage" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"network_id" text,
	"endpoint" text NOT NULL,
	"status" text DEFAULT 'success' NOT NULL,
	"status_code" integer,
	"latency_ms" integer,
	"error_message" text,
	"scan_session_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "candidate_queue" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" bigint NOT NULL,
	"network_id" text NOT NULL,
	"address" text NOT NULL,
	"normalized_address" text NOT NULL,
	"provider" text NOT NULL,
	"token_address" text NOT NULL,
	"token_symbol" text NOT NULL,
	"method" text DEFAULT 'token-holders' NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	"outcome" text,
	"reason" text,
	"total_usd" numeric(38, 6),
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "discovered_wallets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"network_id" text NOT NULL,
	"address" text NOT NULL,
	"normalized_address" text NOT NULL,
	"is_contract" boolean,
	"is_excluded" boolean DEFAULT false NOT NULL,
	"exclusion_reason" text,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"discovery_source" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_token_count" integer DEFAULT 0 NOT NULL,
	"best_estimated_usd" numeric(38, 6),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "networks" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"short_name" text NOT NULL,
	"native_symbol" text NOT NULL,
	"native_decimals" integer DEFAULT 18 NOT NULL,
	"discovery_supported" boolean DEFAULT false NOT NULL,
	"discovery_label" text DEFAULT 'No holder-indexing source' NOT NULL,
	"balance_supported" boolean DEFAULT false NOT NULL,
	"alchemy_network" text,
	"ethplorer_base_url" text,
	"explorer_address_url" text NOT NULL,
	"explorer_tx_url" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_cache" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"network_id" text NOT NULL,
	"token_address" text DEFAULT 'native' NOT NULL,
	"provider" text NOT NULL,
	"usd_price" numeric(38, 18),
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"cross_check" jsonb,
	"raw" jsonb,
	"volume_usd" numeric(38, 6),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_capabilities" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"network_id" text DEFAULT 'all' NOT NULL,
	"discovery_supported" boolean DEFAULT false NOT NULL,
	"balance_supported" boolean DEFAULT false NOT NULL,
	"pricing_supported" boolean DEFAULT false NOT NULL,
	"endpoint_availability" text DEFAULT 'not-tested' NOT NULL,
	"health_status" text DEFAULT 'unknown' NOT NULL,
	"free_tier_limits" jsonb,
	"requires_api_key" boolean DEFAULT false NOT NULL,
	"requires_registration" boolean DEFAULT false NOT NULL,
	"requires_payment_method" boolean DEFAULT false NOT NULL,
	"attribution_required" boolean DEFAULT false NOT NULL,
	"last_tested_at" timestamp with time zone,
	"last_error" text,
	"details" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_credentials" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"network_id" text DEFAULT 'all' NOT NULL,
	"api_key_ciphertext" text NOT NULL,
	"key_masked" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_pauses" (
	"provider" text PRIMARY KEY NOT NULL,
	"paused_until" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"strikes" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_status" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"network_id" text DEFAULT 'all' NOT NULL,
	"status" text DEFAULT 'missing' NOT NULL,
	"key_masked" text,
	"last_checked_at" timestamp with time zone,
	"last_error" text,
	"requests_today" integer DEFAULT 0 NOT NULL,
	"requests_hour" integer DEFAULT 0 NOT NULL,
	"requests_minute" integer DEFAULT 0 NOT NULL,
	"quota_daily" integer,
	"quota_hour" integer,
	"details" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_usage" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"network_id" text DEFAULT 'all' NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"errors" integer DEFAULT 0 NOT NULL,
	"rate_limited" integer DEFAULT 0 NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_reservations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scan_checkpoints" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" bigint NOT NULL,
	"stage" text NOT NULL,
	"cursor" integer DEFAULT 0 NOT NULL,
	"processed_count" integer DEFAULT 0 NOT NULL,
	"payload" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scan_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" bigint,
	"level" text DEFAULT 'info' NOT NULL,
	"stage" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scan_results" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" bigint NOT NULL,
	"wallet_id" bigint NOT NULL,
	"balance_id" bigint,
	"network_id" text NOT NULL,
	"address" text NOT NULL,
	"rank" integer NOT NULL,
	"total_usd" numeric(38, 6) NOT NULL,
	"native_symbol" text NOT NULL,
	"native_quantity" text NOT NULL,
	"native_usd" numeric(38, 6),
	"token_count" integer DEFAULT 0 NOT NULL,
	"priced_count" integer DEFAULT 0 NOT NULL,
	"unpriced_count" integer DEFAULT 0 NOT NULL,
	"priced_value_percent" numeric(6, 2),
	"provider" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"qualifying" boolean DEFAULT true NOT NULL,
	"exclusion_reason" text
);
--> statement-breakpoint
CREATE TABLE "scan_sessions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"config" jsonb NOT NULL,
	"kind" text DEFAULT 'scan' NOT NULL,
	"worker_id" text,
	"lease_expires_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"resume_at" timestamp with time zone,
	"pause_reason" text,
	"control_token_hash" text,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"totals" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scanned_tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"network_id" text NOT NULL,
	"token_address" text NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"decimals" integer NOT NULL,
	"verified" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"holders_limit" integer DEFAULT 50 NOT NULL,
	"last_holders_scanned_at" timestamp with time zone,
	"holders_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallet_assets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"balance_id" bigint NOT NULL,
	"wallet_id" bigint NOT NULL,
	"network_id" text NOT NULL,
	"asset_type" text DEFAULT 'token' NOT NULL,
	"token_address" text,
	"symbol" text NOT NULL,
	"name" text,
	"decimals" integer DEFAULT 18 NOT NULL,
	"quantity" text NOT NULL,
	"raw_balance" text,
	"usd_price" numeric(38, 18),
	"usd_value" numeric(38, 6),
	"priced" boolean DEFAULT false NOT NULL,
	"excluded" boolean DEFAULT false NOT NULL,
	"exclusion_reason" text,
	"spam" boolean DEFAULT false NOT NULL,
	"provider" text NOT NULL,
	"price_updated_at" timestamp with time zone,
	"price_provider" text,
	"price_source" text,
	"price_fetched_at" timestamp with time zone,
	"price_cross_check" jsonb,
	"verification" text,
	"price_confidence" text,
	"indicative_usd" numeric(38, 6)
);
--> statement-breakpoint
CREATE TABLE "wallet_balances" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"wallet_id" bigint NOT NULL,
	"session_id" bigint NOT NULL,
	"network_id" text NOT NULL,
	"address" text NOT NULL,
	"native_symbol" text NOT NULL,
	"native_quantity" text DEFAULT '0' NOT NULL,
	"native_usd" numeric(38, 6),
	"total_usd" numeric(38, 6) DEFAULT 0 NOT NULL,
	"priced_usd" numeric(38, 6) DEFAULT 0 NOT NULL,
	"priced_count" integer DEFAULT 0 NOT NULL,
	"unpriced_count" integer DEFAULT 0 NOT NULL,
	"excluded_count" integer DEFAULT 0 NOT NULL,
	"priced_value_percent" numeric(6, 2),
	"priced_asset_percent" numeric(6, 2),
	"provider" text NOT NULL,
	"is_contract" boolean DEFAULT false NOT NULL,
	"valuation_version" integer DEFAULT 4 NOT NULL,
	"unverified_usd" numeric(38, 6),
	"complete" boolean DEFAULT false NOT NULL,
	"explorer_priced" integer DEFAULT 0 NOT NULL,
	"incomplete_reasons" jsonb,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"raw" jsonb,
	"model" text DEFAULT 'v4' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_usage" ADD CONSTRAINT "api_usage_scan_session_id_scan_sessions_id_fk" FOREIGN KEY ("scan_session_id") REFERENCES "public"."scan_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_queue" ADD CONSTRAINT "candidate_queue_session_id_scan_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."scan_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovered_wallets" ADD CONSTRAINT "discovered_wallets_network_id_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."networks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_checkpoints" ADD CONSTRAINT "scan_checkpoints_session_id_scan_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."scan_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_events" ADD CONSTRAINT "scan_events_session_id_scan_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."scan_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_results" ADD CONSTRAINT "scan_results_session_id_scan_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."scan_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_results" ADD CONSTRAINT "scan_results_wallet_id_discovered_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."discovered_wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_results" ADD CONSTRAINT "scan_results_balance_id_wallet_balances_id_fk" FOREIGN KEY ("balance_id") REFERENCES "public"."wallet_balances"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scanned_tokens" ADD CONSTRAINT "scanned_tokens_network_id_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."networks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_assets" ADD CONSTRAINT "wallet_assets_balance_id_wallet_balances_id_fk" FOREIGN KEY ("balance_id") REFERENCES "public"."wallet_balances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_assets" ADD CONSTRAINT "wallet_assets_wallet_id_discovered_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."discovered_wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_balances" ADD CONSTRAINT "wallet_balances_wallet_id_discovered_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."discovered_wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_balances" ADD CONSTRAINT "wallet_balances_session_id_scan_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."scan_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_usage_created_idx" ON "api_usage" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "api_usage_provider_created_idx" ON "api_usage" USING btree ("provider","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "candidate_queue_session_address_idx" ON "candidate_queue" USING btree ("session_id","network_id","normalized_address");--> statement-breakpoint
CREATE INDEX "candidate_queue_status_idx" ON "candidate_queue" USING btree ("session_id","status","priority");--> statement-breakpoint
CREATE UNIQUE INDEX "discovered_wallets_network_address_idx" ON "discovered_wallets" USING btree ("network_id","normalized_address");--> statement-breakpoint
CREATE INDEX "discovered_wallets_network_excluded_idx" ON "discovered_wallets" USING btree ("network_id","is_excluded");--> statement-breakpoint
CREATE UNIQUE INDEX "price_cache_network_token_provider_idx" ON "price_cache" USING btree ("network_id","token_address","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_capabilities_provider_network_idx" ON "provider_capabilities" USING btree ("provider","network_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_credentials_provider_network_idx" ON "provider_credentials" USING btree ("provider","network_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_status_provider_network_idx" ON "provider_status" USING btree ("provider","network_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_usage_provider_chain_window_idx" ON "provider_usage" USING btree ("provider","network_id","window_start");--> statement-breakpoint
CREATE INDEX "provider_usage_provider_idx" ON "provider_usage" USING btree ("provider");--> statement-breakpoint
CREATE INDEX "rate_reservations_provider_at_idx" ON "rate_reservations" USING btree ("provider","at");--> statement-breakpoint
CREATE UNIQUE INDEX "scan_checkpoints_session_stage_idx" ON "scan_checkpoints" USING btree ("session_id","stage");--> statement-breakpoint
CREATE INDEX "scan_events_session_idx" ON "scan_events" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scan_results_session_wallet_idx" ON "scan_results" USING btree ("session_id","wallet_id");--> statement-breakpoint
CREATE INDEX "scan_results_session_rank_idx" ON "scan_results" USING btree ("session_id","rank");--> statement-breakpoint
CREATE INDEX "scan_sessions_created_idx" ON "scan_sessions" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "scanned_tokens_network_token_idx" ON "scanned_tokens" USING btree ("network_id","token_address");--> statement-breakpoint
CREATE INDEX "scanned_tokens_network_verified_idx" ON "scanned_tokens" USING btree ("network_id","verified");--> statement-breakpoint
CREATE INDEX "wallet_assets_balance_idx" ON "wallet_assets" USING btree ("balance_id");--> statement-breakpoint
CREATE INDEX "wallet_balances_wallet_session_idx" ON "wallet_balances" USING btree ("wallet_id","session_id");--> statement-breakpoint
CREATE INDEX "wallet_balances_total_idx" ON "wallet_balances" USING btree ("total_usd");