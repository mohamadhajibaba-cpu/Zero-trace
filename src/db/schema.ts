import {
  bigserial,
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Rich Wallet Scanner — PostgreSQL schema.
 *
 * All blockchain data is read-only. No private keys, seed phrases, signing
 * material or transaction payloads are ever stored.
 */

export const networks = pgTable("networks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  shortName: text("short_name").notNull(),
  nativeSymbol: text("native_symbol").notNull(),
  nativeDecimals: integer("native_decimals").notNull().default(18),
  discoverySupported: boolean("discovery_supported").notNull().default(false),
  discoveryLabel: text("discovery_label").notNull().default("No holder-indexing source"),
  balanceSupported: boolean("balance_supported").notNull().default(false),
  alchemyNetwork: text("alchemy_network"),
  ethplorerBaseUrl: text("ethplorer_base_url"),
  explorerAddressUrl: text("explorer_address_url").notNull(),
  explorerTxUrl: text("explorer_tx_url").notNull(),
  status: text("status").notNull().default("planned"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const scannedTokens = pgTable("scanned_tokens", {
  id: serial("id").primaryKey(),
  networkId: text("network_id")
    .notNull()
    .references(() => networks.id, { onDelete: "cascade" }),
  tokenAddress: text("token_address").notNull(),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  decimals: integer("decimals").notNull(),
  verified: boolean("verified").notNull().default(true),
  priority: integer("priority").notNull().default(100),
  holdersLimit: integer("holders_limit").notNull().default(50),
  lastHoldersScannedAt: timestamp("last_holders_scanned_at", { withTimezone: true }),
  holdersCount: integer("holders_count"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("scanned_tokens_network_token_idx").on(t.networkId, t.tokenAddress),
  index("scanned_tokens_network_verified_idx").on(t.networkId, t.verified),
]);

export const discoveredWallets = pgTable("discovered_wallets", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  networkId: text("network_id")
    .notNull()
    .references(() => networks.id, { onDelete: "cascade" }),
  address: text("address").notNull(),
  normalizedAddress: text("normalized_address").notNull(),
  isContract: boolean("is_contract"),
  isExcluded: boolean("is_excluded").notNull().default(false),
  exclusionReason: text("exclusion_reason"),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  /** Every token contract that produced this candidate, with holder stats. */
  discoverySource: jsonb("discovery_source").notNull().default([]),
  sourceTokenCount: integer("source_token_count").notNull().default(0),
  bestEstimatedUsd: numeric("best_estimated_usd", { precision: 38, scale: 6, mode: "number" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("discovered_wallets_network_address_idx").on(t.networkId, t.normalizedAddress),
  index("discovered_wallets_network_excluded_idx").on(t.networkId, t.isExcluded),
]);

export const scanSessions = pgTable("scan_sessions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  status: text("status").notNull().default("queued"),
  config: jsonb("config").notNull(),
  kind: text("kind").notNull().default("scan"),
  workerId: text("worker_id"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
  resumeAt: timestamp("resume_at", { withTimezone: true }),
  pauseReason: text("pause_reason"),
  /** Lets the browser that started a public scan cancel/resume it. */
  controlTokenHash: text("control_token_hash"),
  progress: jsonb("progress").notNull().default({}),
  totals: jsonb("totals"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("scan_sessions_created_idx").on(t.createdAt)]);

export const walletBalances = pgTable("wallet_balances", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  walletId: bigint("wallet_id", { mode: "number" })
    .notNull()
    .references(() => discoveredWallets.id, { onDelete: "cascade" }),
  sessionId: bigint("session_id", { mode: "number" })
    .notNull()
    .references(() => scanSessions.id, { onDelete: "cascade" }),
  networkId: text("network_id").notNull(),
  address: text("address").notNull(),
  nativeSymbol: text("native_symbol").notNull(),
  nativeQuantity: text("native_quantity").notNull().default("0"),
  nativeUsd: numeric("native_usd", { precision: 38, scale: 6, mode: "number" }),
  totalUsd: numeric("total_usd", { precision: 38, scale: 6, mode: "number" }).notNull().default(0),
  pricedUsd: numeric("priced_usd", { precision: 38, scale: 6, mode: "number" }).notNull().default(0),
  pricedCount: integer("priced_count").notNull().default(0),
  unpricedCount: integer("unpriced_count").notNull().default(0),
  excludedCount: integer("excluded_count").notNull().default(0),
  pricedValuePercent: numeric("priced_value_percent", { precision: 6, scale: 2, mode: "number" }),
  pricedAssetPercent: numeric("priced_asset_percent", { precision: 6, scale: 2, mode: "number" }),
  provider: text("provider").notNull(),
  isContract: boolean("is_contract").notNull().default(false),
  /** 1 = written by the inflated (x1,000,000) valuation code; 2 = correct. */
  valuationVersion: integer("valuation_version").notNull().default(4),
  unverifiedUsd: numeric("unverified_usd", { precision: 38, scale: 6, mode: "number" }),
  complete: boolean("complete").notNull().default(false),
  explorerPriced: integer("explorer_priced").notNull().default(0),
  incompleteReasons: jsonb("incomplete_reasons"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  raw: jsonb("raw"),
  model: text("model").notNull().default("v4"),
}, (t) => [
  index("wallet_balances_wallet_session_idx").on(t.walletId, t.sessionId),
  index("wallet_balances_total_idx").on(t.totalUsd),
]);

export const walletAssets = pgTable("wallet_assets", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  balanceId: bigint("balance_id", { mode: "number" })
    .notNull()
    .references(() => walletBalances.id, { onDelete: "cascade" }),
  walletId: bigint("wallet_id", { mode: "number" })
    .notNull()
    .references(() => discoveredWallets.id, { onDelete: "cascade" }),
  networkId: text("network_id").notNull(),
  assetType: text("asset_type").notNull().default("token"),
  tokenAddress: text("token_address"),
  symbol: text("symbol").notNull(),
  name: text("name"),
  decimals: integer("decimals").notNull().default(18),
  quantity: text("quantity").notNull(),
  rawBalance: text("raw_balance"),
  usdPrice: numeric("usd_price", { precision: 38, scale: 18, mode: "number" }),
  usdValue: numeric("usd_value", { precision: 38, scale: 6, mode: "number" }),
  priced: boolean("priced").notNull().default(false),
  excluded: boolean("excluded").notNull().default(false),
  exclusionReason: text("exclusion_reason"),
  spam: boolean("spam").notNull().default(false),
  provider: text("provider").notNull(),
  priceUpdatedAt: timestamp("price_updated_at", { withTimezone: true }),
  priceProvider: text("price_provider"),
  priceSource: text("price_source"),
  priceFetchedAt: timestamp("price_fetched_at", { withTimezone: true }),
  priceCrossCheck: jsonb("price_cross_check"),
  verification: text("verification"),
  priceConfidence: text("price_confidence"),
  indicativeUsd: numeric("indicative_usd", { precision: 38, scale: 6, mode: "number" }),
}, (t) => [index("wallet_assets_balance_idx").on(t.balanceId)]);

export const scanResults = pgTable("scan_results", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sessionId: bigint("session_id", { mode: "number" })
    .notNull()
    .references(() => scanSessions.id, { onDelete: "cascade" }),
  walletId: bigint("wallet_id", { mode: "number" })
    .notNull()
    .references(() => discoveredWallets.id, { onDelete: "cascade" }),
  balanceId: bigint("balance_id", { mode: "number" }).references(() => walletBalances.id, {
    onDelete: "set null",
  }),
  networkId: text("network_id").notNull(),
  address: text("address").notNull(),
  rank: integer("rank").notNull(),
  totalUsd: numeric("total_usd", { precision: 38, scale: 6, mode: "number" }).notNull(),
  nativeSymbol: text("native_symbol").notNull(),
  nativeQuantity: text("native_quantity").notNull(),
  nativeUsd: numeric("native_usd", { precision: 38, scale: 6, mode: "number" }),
  tokenCount: integer("token_count").notNull().default(0),
  pricedCount: integer("priced_count").notNull().default(0),
  unpricedCount: integer("unpriced_count").notNull().default(0),
  pricedValuePercent: numeric("priced_value_percent", { precision: 6, scale: 2, mode: "number" }),
  provider: text("provider").notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  qualifying: boolean("qualifying").notNull().default(true),
  exclusionReason: text("exclusion_reason"),
}, (t) => [
  uniqueIndex("scan_results_session_wallet_idx").on(t.sessionId, t.walletId),
  index("scan_results_session_rank_idx").on(t.sessionId, t.rank),
]);

export const apiUsage = pgTable("api_usage", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  provider: text("provider").notNull(),
  networkId: text("network_id"),
  endpoint: text("endpoint").notNull(),
  status: text("status").notNull().default("success"),
  statusCode: integer("status_code"),
  latencyMs: integer("latency_ms"),
  errorMessage: text("error_message"),
  scanSessionId: bigint("scan_session_id", { mode: "number" }).references(() => scanSessions.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("api_usage_created_idx").on(t.createdAt),
  index("api_usage_provider_created_idx").on(t.provider, t.createdAt),
]);

export const providerStatus = pgTable("provider_status", {
  id: serial("id").primaryKey(),
  provider: text("provider").notNull(),
  networkId: text("network_id").notNull().default("all"),
  status: text("status").notNull().default("missing"),
  keyMasked: text("key_masked"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastError: text("last_error"),
  requestsToday: integer("requests_today").notNull().default(0),
  requestsHour: integer("requests_hour").notNull().default(0),
  requestsMinute: integer("requests_minute").notNull().default(0),
  quotaDaily: integer("quota_daily"),
  quotaHour: integer("quota_hour"),
  details: jsonb("details"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("provider_status_provider_network_idx").on(t.provider, t.networkId)]);

/**
 * API credentials are encrypted at rest (AES-256-GCM) and are never returned
 * to the browser. Only a masked fingerprint is exposed.
 */
export const providerCredentials = pgTable("provider_credentials", {
  id: serial("id").primaryKey(),
  provider: text("provider").notNull(),
  networkId: text("network_id").notNull().default("all"),
  apiKeyCiphertext: text("api_key_ciphertext").notNull(),
  keyMasked: text("key_masked").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("provider_credentials_provider_network_idx").on(t.provider, t.networkId)]);

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const scanEvents = pgTable("scan_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sessionId: bigint("session_id", { mode: "number" }).references(() => scanSessions.id, {
    onDelete: "cascade",
  }),
  level: text("level").notNull().default("info"),
  stage: text("stage").notNull(),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("scan_events_session_idx").on(t.sessionId)]);

/* ------------------------------------------------------------------ */
/* Multi-provider capability model                                     */
/* ------------------------------------------------------------------ */

export const providerCapabilities = pgTable("provider_capabilities", {
  id: serial("id").primaryKey(),
  provider: text("provider").notNull(),
  networkId: text("network_id").notNull().default("all"),
  discoverySupported: boolean("discovery_supported").notNull().default(false),
  balanceSupported: boolean("balance_supported").notNull().default(false),
  pricingSupported: boolean("pricing_supported").notNull().default(false),
  endpointAvailability: text("endpoint_availability").notNull().default("not-tested"),
  healthStatus: text("health_status").notNull().default("unknown"),
  freeTierLimits: jsonb("free_tier_limits"),
  requiresApiKey: boolean("requires_api_key").notNull().default(false),
  requiresRegistration: boolean("requires_registration").notNull().default(false),
  requiresPaymentMethod: boolean("requires_payment_method").notNull().default(false),
  attributionRequired: boolean("attribution_required").notNull().default(false),
  lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
  lastError: text("last_error"),
  details: jsonb("details"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("provider_capabilities_provider_network_idx").on(t.provider, t.networkId)]);

/** Per-provider, per-chain daily usage counters. */
export const providerUsage = pgTable("provider_usage", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  provider: text("provider").notNull(),
  networkId: text("network_id").notNull().default("all"),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  requests: integer("requests").notNull().default(0),
  errors: integer("errors").notNull().default(0),
  rateLimited: integer("rate_limited").notNull().default(0),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("provider_usage_provider_chain_window_idx").on(t.provider, t.networkId, t.windowStart),
  index("provider_usage_provider_idx").on(t.provider),
]);

/** Persistent candidate queue for fair scheduling and resumable scans. */
export const candidateQueue = pgTable("candidate_queue", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sessionId: bigint("session_id", { mode: "number" })
    .notNull()
    .references(() => scanSessions.id, { onDelete: "cascade" }),
  networkId: text("network_id").notNull(),
  address: text("address").notNull(),
  normalizedAddress: text("normalized_address").notNull(),
  provider: text("provider").notNull(),
  tokenAddress: text("token_address").notNull(),
  tokenSymbol: text("token_symbol").notNull(),
  method: text("method").notNull().default("token-holders"),
  priority: integer("priority").notNull().default(100),
  status: text("status").notNull().default("queued"),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  outcome: text("outcome"),
  reason: text("reason"),
  totalUsd: numeric("total_usd", { precision: 38, scale: 6, mode: "number" }),
  sources: jsonb("sources").notNull().default([]),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("candidate_queue_session_address_idx").on(t.sessionId, t.networkId, t.normalizedAddress),
  index("candidate_queue_status_idx").on(t.sessionId, t.status, t.priority),
]);

/** Scan checkpoints so interrupted scans resume without losing progress. */
export const scanCheckpoints = pgTable("scan_checkpoints", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sessionId: bigint("session_id", { mode: "number" })
    .notNull()
    .references(() => scanSessions.id, { onDelete: "cascade" }),
  stage: text("stage").notNull(),
  cursor: integer("cursor").notNull().default(0),
  processedCount: integer("processed_count").notNull().default(0),
  payload: jsonb("payload"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("scan_checkpoints_session_stage_idx").on(t.sessionId, t.stage)]);

/** Verified USD price cache with provider, source and timestamp. */
export const priceCache = pgTable("price_cache", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  networkId: text("network_id").notNull(),
  tokenAddress: text("token_address").notNull().default("native"),
  provider: text("provider").notNull(),
  usdPrice: numeric("usd_price", { precision: 38, scale: 18, mode: "number" }),
  source: text("source").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  stale: boolean("stale").notNull().default(false),
  crossCheck: jsonb("cross_check"),
  raw: jsonb("raw"),
  volumeUsd: numeric("volume_usd", { precision: 38, scale: 6, mode: "number" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("price_cache_network_token_provider_idx").on(t.networkId, t.tokenAddress, t.provider)]);

/** One row per outbound request slot. Shared quota across scans and instances. */
export const rateReservations = pgTable("rate_reservations", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  provider: text("provider").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("rate_reservations_provider_at_idx").on(t.provider, t.at)]);

export const providerPauses = pgTable("provider_pauses", {
  provider: text("provider").primaryKey(),
  pausedUntil: timestamp("paused_until", { withTimezone: true }).notNull(),
  reason: text("reason").notNull(),
  strikes: integer("strikes").notNull().default(1),
});

export const adminSessions = pgTable("admin_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  /** Changing the admin password invalidates existing sessions. */
  passwordFingerprint: text("password_fingerprint").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
