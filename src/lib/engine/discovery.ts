import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/db";
import { scanResults, walletAssets, walletBalances } from "@/db/schema";
import { DEFAULT_SCAN_CONFIG, NETWORK_MAP, findKnownEntity, type NetworkId, type ScanConfig } from "@/lib/config";
import { microToNumber, rawTimesPriceToMicro } from "@/lib/decimal";
import {
  getOrCreateWallet,
  getScanCheckpoint,
  getVerifiedTokens,
  logScanEvent,
  updateWalletStatus,
  upsertScanCheckpoint,
} from "@/lib/db/queries";
import { resolvePrice } from "@/lib/pricing";
import { configureAdapters, getWalletSnapshot } from "@/lib/providers";
import { discoverHolders, discoverySources } from "@/lib/providers/discovery";
import { describeError, ProviderError, ProviderPausedError } from "@/lib/providers/http";
import { routescan } from "@/lib/providers/routescan";
import { classifyWallet, toBigInt } from "@/lib/providers/valuation";
import { verifySnapshot, type VerifiedSnapshot } from "@/lib/providers/verify";
import * as store from "./store";

const CHUNK = 3;
export const VALUATION_VERSION = 4;
const MAX_ATTEMPTS = 3;

interface Progress {
  stage: "discovery" | "processing" | "paused" | "completed";
  message: string;
  discoverySources: Array<{ provider: string; ok: boolean; count: number; error?: string }>;
  updatedAt?: string;
}

async function saveProgress(sessionId: number, progress: Progress, workerId: string) {
  progress.updatedAt = new Date().toISOString();
  await db.execute(sql`update scan_sessions set progress = ${JSON.stringify(progress)}::jsonb, updated_at = now() where id = ${sessionId} and worker_id = ${workerId} and status = 'running'`);
}

/** Release the job. Only the owning worker may change its state. */
/** A candidate-limit pause needs a human decision, so it says so explicitly. */
async function finish(sessionId: number, workerId: string, status: "paused" | "completed" | "failed", reason: string | null, resumeAt: Date | null) {
  await db.execute(sql`
    update scan_sessions set status = ${status}, pause_reason = ${status === "paused" ? reason : null},
      error = ${status === "failed" ? reason : null}, resume_at = ${resumeAt?.toISOString() ?? null},
      worker_id = null, lease_expires_at = null, finished_at = ${status === "paused" ? null : new Date().toISOString()},
      updated_at = now()
    where id = ${sessionId} and worker_id = ${workerId} and status = 'running'`);
  await logScanEvent(sessionId, status === "failed" ? "error" : status === "completed" ? "success" : "warn", status, reason ?? "Scan completed: every queued candidate was processed");
}

/** Hand the job back cleanly when a time-limited invocation runs out. */
async function yieldIfDue(sessionId: number, workerId: string, deadline: number): Promise<boolean> {
  if (Date.now() < deadline) return false;
  await store.releaseCandidates(sessionId, workerId);
  await db.execute(sql`update scan_sessions set status = 'queued', worker_id = null, lease_expires_at = null, updated_at = now()
    where id = ${sessionId} and worker_id = ${workerId} and status = 'running'`);
  return true;
}

export async function runSession(sessionId: number, workerId: string, signal: AbortSignal, deadline = Infinity): Promise<void> {
  await configureAdapters();
  const row = await db.execute(sql`select config, progress from scan_sessions where id = ${sessionId}`);
  if (!row.rows[0]) return;
  const config = { ...DEFAULT_SCAN_CONFIG, ...(row.rows[0].config as Partial<ScanConfig>) };
  const progress: Progress = { stage: "discovery", message: "Discovering candidates", discoverySources: [] };
  const ctx = { sessionId, signal };

  try {
    /* ---- Discovery, checkpointed per token ---- */
    const checkpoint = await getScanCheckpoint(sessionId, "discovery");
    const state = {
      done: [] as string[],
      records: 0,
      transfers: false,
      plan: null as null | Array<{ networkId: string; tokenAddress: string; symbol: string; decimals: number }>,
      ...((checkpoint?.payload as object | null) ?? {}),
    };
    // The token list is fixed on first run, so later registry changes never alter a resumed scan.
    if (!state.plan) {
      state.plan = (await getVerifiedTokens(config.networks, config.tokensPerNetwork)).map(
        ({ networkId, tokenAddress, symbol, decimals }) => ({ networkId, tokenAddress, symbol, decimals }),
      );
      await upsertScanCheckpoint(sessionId, "discovery", { payload: state });
    }
    const tokens = state.plan;
    let discoveryRetry: Date | null = null;
    let pendingTokens = 0;
    const seeds: string[] = [];

    for (const token of tokens) {
      if (signal.aborted || (await yieldIfDue(sessionId, workerId, deadline))) return;
      const network = token.networkId as NetworkId;
      const key = `${network}:${token.tokenAddress.toLowerCase()}`;
      if (state.done.includes(key)) continue;
      if (!(await discoverySources(network)).length) {
        throw new Error(`No holder-index source is configured for ${NETWORK_MAP[network].name}`);
      }
      progress.message = `Indexing ${token.symbol} holders on ${NETWORK_MAP[network].shortName}`;
      await saveProgress(sessionId, progress, workerId);
      const found = await discoverHolders(network, token.tokenAddress, config.holdersPerToken, ctx);
      progress.discoverySources = found.report;
      if (!found.ok) {
        pendingTokens += 1;
        discoveryRetry = found.retryAt ?? new Date(Date.now() + 300_000);
        await logScanEvent(sessionId, "warn", "discovery", `${token.symbol}: ${found.report.map((r) => r.error).join("; ")}`);
        continue;
      }
      const price = await resolvePrice("dia", network, token.tokenAddress, ctx);
      await store.enqueue(
        sessionId,
        found.holders.map((holder, index) => {
          const estimatedUsd =
            price.status === "verified"
              ? microToNumber(rawTimesPriceToMicro(toBigInt(holder.rawBalance), token.decimals, price.quote.usdPrice))
              : 0;
          return {
            network,
            address: holder.address,
            method: "token-holders",
            // Rank inside each token list gives round-robin fairness. Holders
            // already above the maximum in one token are checked last.
            priority: (estimatedUsd > config.maxValue ? 10_000 : 0) + index,
            source: { tokenAddress: token.tokenAddress, symbol: token.symbol, provider: (holder.providers ?? []).join("+"), estimatedUsd },
          };
        }),
      );
      if (network === "ethereum" && found.holders[0]) seeds.push(found.holders[0].address);
      state.records += found.report.reduce((n, r) => n + r.count, 0);
      state.done.push(key);
      await upsertScanCheckpoint(sessionId, "discovery", { processedCount: state.done.length, payload: state });
    }

    if (!state.transfers && seeds.length) {
      try {
        const sample = await routescan.getTransferCandidates("ethereum", seeds, 20, ctx);
        await store.enqueue(
          sessionId,
          sample.map((holder, index) => ({
            network: "ethereum",
            address: holder.address,
            method: "transfer-derived",
            priority: 20_000 + index,
            source: { tokenAddress: "transfer-derived", symbol: "TRANSFER", provider: "routescan", estimatedUsd: 0 },
          })),
        );
        state.transfers = true;
        await upsertScanCheckpoint(sessionId, "discovery", { payload: state });
      } catch (error) {
        await logScanEvent(sessionId, "warn", "discovery", `Transfer sample unavailable: ${describeError(error)}`);
      }
    }

    /* ---- Processing in bounded, leased chunks ---- */
    progress.stage = "processing";
    for (;;) {
      if (signal.aborted || (await yieldIfDue(sessionId, workerId, deadline))) return;
      let size = CHUNK;
      if (config.maxCandidates > 0) {
        const done = await db.execute(sql`select count(*)::int as n from candidate_queue where session_id = ${sessionId} and status in ('processed','failed')`);
        size = Math.min(CHUNK, config.maxCandidates - Number(done.rows[0].n));
        if (size <= 0) {
          const left = await db.execute(sql`select 1 from candidate_queue where session_id = ${sessionId} and status = 'queued' limit 1`);
          if (left.rows.length) {
            await finish(sessionId, workerId, "paused", `Candidate limit of ${config.maxCandidates} reached. Resume to process the rest.`, null);
            return;
          }
          break;
        }
      }
      const chunk = await store.claimCandidates(sessionId, workerId, size);
      if (!chunk.length) break;
      for (const candidate of chunk) {
        if (signal.aborted || (await yieldIfDue(sessionId, workerId, deadline))) return;
        progress.message = `Verifying ${candidate.address}`;
        await saveProgress(sessionId, progress, workerId);
        await processCandidate(sessionId, candidate, config, signal, workerId);
      }
    }

    const waiting = await db.execute(sql`
      select count(*)::int as n, min(next_attempt_at) as next, (array_agg(reason order by next_attempt_at))[1] as reason
      from candidate_queue where session_id = ${sessionId} and status <> 'processed' and status <> 'failed'`);
    const left = Number(waiting.rows[0].n);
    if (left > 0 || pendingTokens > 0) {
      const candidateRetry = waiting.rows[0].next ? new Date(waiting.rows[0].next as string) : null;
      const times = [discoveryRetry, candidateRetry].filter((date): date is Date => date !== null);
      const resumeAt = new Date(Math.max(Date.now() + 30_000, Math.min(...times.map((date) => date.getTime()), Date.now() + 3_600_000)));
      progress.stage = "paused";
      progress.message = `Waiting for provider quota: ${left} candidates and ${pendingTokens} token lists pending`;
      await saveProgress(sessionId, progress, workerId);
      await finish(sessionId, workerId, "paused", `${progress.message}. ${waiting.rows[0].reason ?? ""}`.slice(0, 400), resumeAt);
      return;
    }
    const failed = await db.execute(sql`select count(*)::int as n from candidate_queue where session_id=${sessionId} and status='failed'`);
    if (Number(failed.rows[0].n) > 0) {
      await finish(sessionId, workerId, "paused", "Some candidates failed after bounded retries; resume to retry them.", null);
      return;
    }
    progress.stage = "completed";
    progress.message = "All queued candidates processed";
    await saveProgress(sessionId, progress, workerId);
    await finish(sessionId, workerId, "completed", null, null);
  } catch (error) {
    if (signal.aborted || (error instanceof ProviderError && error.code === "CANCELLED")) return;
    await store.releaseCandidates(sessionId, workerId);
    if (error instanceof ProviderPausedError) {
      await finish(sessionId, workerId, "paused", error.message.slice(0, 400), error.retryAt);
    } else {
      // Database or network hiccups retry a few times before the scan is failed.
      const recent = await db.execute(sql`select count(*)::int as n from scan_events
        where session_id = ${sessionId} and stage = 'retry' and created_at > now() - interval '1 hour'`);
      if (Number(recent.rows[0].n) < 3) {
        await logScanEvent(sessionId, "warn", "retry", describeError(error));
        await finish(sessionId, workerId, "paused", "Temporary error; retrying automatically.", new Date(Date.now() + 60_000));
      } else {
        await finish(sessionId, workerId, "failed", describeError(error), null);
      }
    }
  }
}

async function processCandidate(sessionId: number, candidate: store.Candidate, config: ScanConfig, signal: AbortSignal, workerId: string) {
  const network = candidate.networkId as NetworkId;
  const ctx = { sessionId, signal };
  const entity = findKnownEntity(network, candidate.address);
  if (entity && config.excludeKnownEntities) {
    await markDone(candidate.id, "excluded", `Known ${entity.type}: ${entity.label}`, null, workerId);
    return;
  }
  try {
    const snapshot = await verifySnapshot(await getWalletSnapshot(network, candidate.address, config.balanceProvider, ctx), ctx);
    const result = classifyWallet({
      verifiedUsd: microToNumber(snapshot.totalUsdMicro),
      unverifiedUsd: microToNumber(snapshot.unverifiedUsdMicro),
      truncated: Boolean(snapshot.truncated),
      deferred: snapshot.deferredUntil !== null,
      unpricedCount: snapshot.unpricedCount,
      min: config.minValue,
      max: config.maxValue,
    });
    // Waiting on a price: try again later instead of guessing (bounded).
    if (result.outcome === "incomplete" && snapshot.deferredUntil && candidate.attempts < MAX_ATTEMPTS - 1) {
      await store.deferCandidate(candidate.id, snapshot.deferredUntil, "Waiting for price provider quota", true);
      return;
    }
    let contract = snapshot.isContract;
    if (contract === null && result.outcome === "qualifying" && network === "ethereum") {
      contract = await routescan.isContract(network, candidate.address, ctx);
    }
    snapshot.isContract = contract;
    const excluded = contract === true && config.excludeContracts;
    await persist(sessionId, candidate, snapshot, excluded ? "excluded" : result.outcome, result, excluded ? "Smart contract" : result.reasons.join(". "), workerId);
  } catch (error) {
    if (signal.aborted || (error instanceof ProviderError && error.code === "CANCELLED")) throw error;
    if (error instanceof ProviderPausedError) {
      await store.deferCandidate(candidate.id, error.retryAt, error.message, false);
      // Nothing else on this network can be verified before then if the same providers serve it.
      if (network === "bsc") {
        await db.execute(sql`update candidate_queue set next_attempt_at = ${error.retryAt.toISOString()}, reason = ${error.message.slice(0, 400)}
          where session_id = ${sessionId} and network_id = ${network} and status = 'queued'`);
      }
      return;
    }
    const message = describeError(error);
    await logScanEvent(sessionId, "warn", "balance", `${candidate.address}: ${message}`);
    if (candidate.attempts + 1 >= MAX_ATTEMPTS) {
      await db.execute(sql`update candidate_queue set status = 'failed', outcome = 'unverified', reason = ${message.slice(0, 400)},
        attempts = attempts + 1, lease_owner = null, processed_at = now() where id = ${candidate.id}`);
    } else {
      await store.deferCandidate(candidate.id, new Date(Date.now() + 60_000), message, true);
    }
  }
}

async function markDone(id: number, outcome: string, reason: string, total: number | null, workerId: string) {
  const updated = await db.execute(sql`update candidate_queue set status = 'processed', outcome = ${outcome}, reason = ${reason || null},
    total_usd = ${total}, lease_owner = null, processed_at = now() where id = ${id} and lease_owner = ${workerId} and status = 'processing' returning id`);
  if (!updated.rows.length) throw new ProviderError("Candidate lease lost", "CANCELLED");
}

/** Store a verified snapshot. Re-processing replaces the row, so no duplicates. */
export async function saveSnapshot(
  sessionId: number,
  walletId: number,
  snapshot: VerifiedSnapshot,
  verdict: { complete: boolean; reasons: string[] },
): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`snapshot:${sessionId}:${walletId}`}))`);
    const existing = await tx.execute(sql`select id from wallet_balances where wallet_id=${walletId} and session_id=${sessionId} and valuation_version=4 and fetched_at>now()-interval '10 minutes' order by id desc limit 1`);
    if (existing.rows[0]) return Number(existing.rows[0].id);
    const [balance] = await tx
      .insert(walletBalances)
      .values({
        walletId,
        sessionId,
        networkId: snapshot.network,
        address: snapshot.address,
        nativeSymbol: snapshot.nativeSymbol,
        nativeQuantity: snapshot.nativeQuantity,
        nativeUsd: microToNumber(snapshot.nativeUsdMicro),
        totalUsd: microToNumber(snapshot.totalUsdMicro),
        pricedUsd: microToNumber(snapshot.totalUsdMicro),
        unverifiedUsd: microToNumber(snapshot.unverifiedUsdMicro),
        pricedCount: snapshot.pricedCount,
        unpricedCount: snapshot.unpricedCount,
        excludedCount: snapshot.excludedCount,
        pricedValuePercent: snapshot.pricedValuePercent,
        pricedAssetPercent: snapshot.pricedAssetPercent,
        provider: snapshot.provider,
        isContract: snapshot.isContract ?? false,
        valuationVersion: VALUATION_VERSION,
        complete: verdict.complete,
        explorerPriced: snapshot.explorerPriced,
        incompleteReasons: verdict.reasons,
        fetchedAt: new Date(snapshot.fetchedAt),
      })
      .returning({ id: walletBalances.id });
    if (snapshot.assets.length) {
      await tx.insert(walletAssets).values(
        snapshot.assets.map((asset) => ({
          balanceId: balance.id,
          walletId,
          networkId: snapshot.network,
          assetType: asset.type,
          tokenAddress: asset.tokenAddress,
          symbol: asset.symbol,
          name: asset.name,
          decimals: asset.decimals,
          quantity: asset.quantity,
          rawBalance: asset.rawBalance,
          usdPrice: asset.usdPrice === null ? null : Number(asset.usdPrice),
          usdValue: microToNumber(asset.usdValueMicro),
          indicativeUsd: microToNumber(asset.indicativeUsdMicro ?? 0n),
          priced: asset.priced,
          excluded: asset.excluded,
          exclusionReason: asset.exclusionReason,
          verification: asset.verification,
          priceConfidence: asset.priceConfidence ?? null,
          spam: asset.spam,
          provider: asset.provider,
          priceProvider: asset.priceProvider ?? null,
          priceSource: asset.priceSource ?? null,
          priceFetchedAt: asset.priceFetchedAt ? new Date(asset.priceFetchedAt) : null,
        })),
      );
    }
    return balance.id;
  });
}

async function persist(
  sessionId: number,
  candidate: store.Candidate,
  snapshot: VerifiedSnapshot,
  outcome: string,
  verdict: { complete: boolean; reasons: string[] },
  reason: string,
  workerId: string,
) {
  const walletId = await getOrCreateWallet(snapshot.network, candidate.address);
  await updateWalletStatus(walletId, {
    isContract: snapshot.isContract,
    isExcluded: outcome === "excluded",
    exclusionReason: outcome === "excluded" ? reason : null,
  });
  await db.execute(sql`update discovered_wallets set discovery_source = ${JSON.stringify(candidate.sources)}::jsonb,
    source_token_count = ${candidate.sources.length}, last_seen_at = now() where id = ${walletId}`);
  const owned = await db.execute(sql`select 1 from candidate_queue where id=${candidate.id} and lease_owner=${workerId} and status='processing'`);
  if (!owned.rows.length) return;
  const balanceId = await saveSnapshot(sessionId, walletId, snapshot, verdict);
  const total = microToNumber(snapshot.totalUsdMicro);
  await db.execute(sql`update scan_results set qualifying=false where session_id=${sessionId} and wallet_id=${walletId}`);
  if (outcome === "qualifying") {
    await db.insert(scanResults).values({
      sessionId,
      walletId,
      balanceId,
      networkId: snapshot.network,
      address: candidate.address,
      rank: 0,
      totalUsd: total,
      nativeSymbol: snapshot.nativeSymbol,
      nativeQuantity: snapshot.nativeQuantity,
      nativeUsd: microToNumber(snapshot.nativeUsdMicro),
      tokenCount: snapshot.assets.length,
      pricedCount: snapshot.pricedCount,
      unpricedCount: snapshot.unpricedCount,
      pricedValuePercent: snapshot.pricedValuePercent,
      provider: snapshot.provider,
    }).onConflictDoUpdate({ target: [scanResults.sessionId, scanResults.walletId], set: { balanceId, totalUsd: total, rank: 0, qualifying: true, checkedAt: new Date(), tokenCount: snapshot.assets.length, pricedCount: snapshot.pricedCount, unpricedCount: snapshot.unpricedCount, pricedValuePercent: snapshot.pricedValuePercent, provider: snapshot.provider } });
  }
  await markDone(candidate.id, outcome, reason, total, workerId);
}

export function normalizeScanConfig(input: Partial<ScanConfig> | null | undefined): ScanConfig {
  const raw = input ?? {};
  const bounded = (value: unknown, min: number, max: number, fallback: number) =>
    value !== undefined && value !== null && Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Math.floor(Number(value)))) : fallback;
  const networks = Array.isArray(raw.networks) ? raw.networks.filter((n) => n === "ethereum" || n === "bsc") : DEFAULT_SCAN_CONFIG.networks;
  return {
    ...DEFAULT_SCAN_CONFIG,
    minValue: bounded(raw.minValue, 0, 1e12, DEFAULT_SCAN_CONFIG.minValue),
    maxValue: bounded(raw.maxValue, 0, 1e12, DEFAULT_SCAN_CONFIG.maxValue),
    maxResults: [10, 25, 50].includes(Number(raw.maxResults)) ? Number(raw.maxResults) : 10,
    networks,
    tokensPerNetwork: bounded(raw.tokensPerNetwork, 1, 20, DEFAULT_SCAN_CONFIG.tokensPerNetwork),
    holdersPerToken: bounded(raw.holdersPerToken, 10, 500, DEFAULT_SCAN_CONFIG.holdersPerToken),
    maxCandidates: bounded(raw.maxCandidates, 0, 5000, 0),
    balanceProvider: raw.balanceProvider ?? "auto",
    excludeContracts: raw.excludeContracts ?? true,
    excludeKnownEntities: raw.excludeKnownEntities ?? true,
    excludeSpam: true,
  };
}
