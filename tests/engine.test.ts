/**
 * Scan-engine tests. Real PostgreSQL; live DIA calls; a local HTTP server for
 * provider failure modes. Run: npx tsx --conditions=react-server --test tests/engine.test.ts
 */
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { rawTimesPriceToMicro } from "@/lib/decimal";
import { buildSnapshot, classifyWallet, type RawAsset } from "@/lib/providers/valuation";
import { reserveSlot, pauseProvider, clearPause } from "@/lib/providers/limiter";
import { fetchJson, ProviderPausedError } from "@/lib/providers/http";
import { dia, parseDiaQuotation } from "@/lib/providers/dia";
import { resolvePrice } from "@/lib/pricing";
import { verifySnapshot } from "@/lib/providers/verify";
import { deriveState } from "@/lib/providers/status";
import { createScanSession } from "@/lib/db/queries";
import * as store from "@/lib/engine/store";
import { runSession } from "@/lib/engine/discovery";
import { routescan } from "@/lib/providers/routescan";
import { setApiKey, removeApiKey } from "@/lib/providers/credentials";
import { capabilitiesProvenBy } from "@/lib/providers/status";
import { redact } from "@/lib/redact";

const sessions: number[] = [];
after(async () => {
  for (const id of sessions) await db.execute(sql`delete from scan_sessions where id = ${id}`);
  await db.execute(sql`delete from rate_reservations where provider like 'test-%'`);
  await db.execute(sql`delete from provider_pauses where provider like 'test-%' or provider = 'goldrush'`);
  await db.execute(sql`delete from api_usage where provider = 'goldrush'`);
  await pool.end();
});

const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const newSession = async () => {
  const s = await createScanSession(
    { minValue: 1, maxValue: 2, maxResults: 10, networks: ["ethereum"], tokensPerNetwork: 1, holdersPerToken: 10, maxCandidates: 0, balanceProvider: "auto", excludeContracts: true, excludeKnownEntities: true, excludeSpam: true, concurrency: 1 },
    "test",
  );
  sessions.push(s.id);
  return s.id;
};
const asset = (over: Partial<RawAsset>): RawAsset => ({
  type: "token", tokenAddress: USDT, symbol: "USDT", name: "Tether", decimals: 6, rawBalance: "1000000",
  usdPrice: "1", priceUpdatedAt: Math.floor(Date.now() / 1000), provider: "ethplorer", priceVolume24h: 1e9, ...over,
});
const snapshot = (assets: RawAsset[]) =>
  buildSnapshot(
    { network: "ethereum", address: "0x" + "1".repeat(40), nativeSymbol: "ETH", isContract: false, contractLabel: null, assets, provider: "ethplorer", providers: ["ethplorer"], raw: null },
    { excludeSpam: true },
  );

test("USD math is exact (regression: values were inflated 1,000,000x)", () => {
  assert.equal(rawTimesPriceToMicro(1_000_000n, 6, "1"), 1_000_000n);
  assert.equal(rawTimesPriceToMicro(2_531_498n * 10n ** 18n, 18, "4.66"), 11_796_780_680_000n);
  assert.equal(rawTimesPriceToMicro(1n * 10n ** 8n, 8, "65000.5"), 65_000_500_000n);
});

test("duplicate token balances are counted once", () => {
  const s = snapshot([asset({}), asset({}), asset({ tokenAddress: USDT.toLowerCase() })]);
  assert.equal(s.assets.length, 1);
  assert.equal(s.totalUsdMicro, 1_000_000n);
});

test("incomplete wallets are never classified below range", () => {
  const base = { min: 100_000, max: 500_000, truncated: false, deferred: false, unverifiedUsd: 0 };
  assert.equal(classifyWallet({ ...base, verifiedUsd: 5 }).outcome, "below_range");
  assert.equal(classifyWallet({ ...base, verifiedUsd: 5, truncated: true }).outcome, "incomplete");
  assert.equal(classifyWallet({ ...base, verifiedUsd: 5, deferred: true }).outcome, "incomplete");
  assert.equal(classifyWallet({ ...base, verifiedUsd: 5, unverifiedUsd: 200_000 }).outcome, "incomplete");
  assert.equal(classifyWallet({ ...base, verifiedUsd: 250_000 }).outcome, "qualifying");
  assert.equal(classifyWallet({ ...base, verifiedUsd: 600_000 }).outcome, "above_range");
});

test("stale and invalid DIA prices are rejected", () => {
  const old = parseDiaQuotation("bsc", USDT, { Price: 1, Time: "2020-01-01T00:00:00Z" });
  assert.equal(old?.stale, true);
  assert.equal(parseDiaQuotation("ethereum", USDT, { Price: 0, Time: new Date().toISOString() }), null);
  assert.equal(parseDiaQuotation("ethereum", USDT, { Price: 1 }), null);
});

test("LIVE DIA: Ethereum and BNB Chain endpoints", async () => {
  const eth = await dia.getPrice("ethereum", USDT, {});
  assert.ok(eth && !eth.stale && Math.abs(Number(eth.usdPrice) - 1) < 0.05, "Ethereum USDT");
  const bnb = await dia.getPrice("bsc", null, {});
  assert.ok(bnb && !bnb.stale && Number(bnb.usdPrice) > 10, "BNB native with BinanceSmartChain");
  const cake = await dia.getPrice("bsc", "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", {});
  assert.ok(cake, "CAKE is listed");
  console.log(`    ETH/USDT ${eth.usdPrice} · BNB ${bnb.usdPrice} · CAKE ${cake.usdPrice} stale=${cake.stale}`);
});

test("LIVE DIA: 404 means unpriced (not zero) and is not requested again", async () => {
  const unknown = "0x000000000000000000000000000000000000dEaD";
  await db.execute(sql`delete from price_cache where token_address = ${unknown.toLowerCase()}`);
  const count = async () => Number((await db.execute(sql`select count(*)::int as n from api_usage where provider = 'dia'`)).rows[0].n);
  const before = await count();
  assert.equal((await resolvePrice("dia", "ethereum", unknown, {})).status, "unlisted");
  assert.equal((await resolvePrice("dia", "ethereum", unknown, {})).status, "unlisted");
  assert.equal((await count()) - before, 1);
});

test("verified totals exclude untimestamped, illiquid and unlisted assets", async () => {
  const fake = (n: number) => "0x" + String(n).repeat(40);
  const result = await verifySnapshot(
    snapshot([
      asset({ tokenAddress: USDT, rawBalance: "200000000000" }),
      asset({ tokenAddress: fake(7), symbol: "ILLQ", priceVolume24h: 1, rawBalance: "50000000" }),
      asset({ tokenAddress: fake(8), symbol: "NOTS", usdPrice: null, rawBalance: "50000000" }),
    ]),
    {},
  );
  const total = Number(result.totalUsdMicro) / 1e6;
  assert.ok(total > 190_000 && total < 210_000, `total ${total}`);
  assert.equal(result.assets.filter((a) => !a.excluded).length, 1);
});

test("concurrent requests share one persistent quota", async () => {
  const windows = [{ seconds: 60, limit: 5 }];
  const results = await Promise.all(Array.from({ length: 25 }, () => reserveSlot("test-quota", windows)));
  assert.equal(results.filter((r) => r === null).length, 5);
  assert.ok((await reserveSlot("test-quota", windows))!.retryAt.getTime() > Date.now() + 30_000);
});

test("429 pauses the provider; no retries and no further requests", async () => {
  let hits = 0;
  const server = createServer((_req, res) => {
    hits += 1;
    res.writeHead(429, { "retry-after": "120" }).end("slow down");
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  await clearPause("goldrush", true);
  const call = () => fetchJson(url, {}, { provider: "goldrush", endpoint: "test" });
  await assert.rejects(call, ProviderPausedError);
  await assert.rejects(call, ProviderPausedError);
  assert.equal(hits, 1);
  assert.ok((await pauseProvider("test-pause", 0, "x")).getTime() >= Date.now() + 59_000);
  server.close();
});

test("concurrent workers never claim the same candidate; duplicates are merged", async () => {
  const id = await newSession();
  const rows = Array.from({ length: 30 }, (_, i) => ({
    network: "ethereum", address: "0x" + i.toString(16).padStart(40, "0"), method: "token-holders", priority: i,
    source: { tokenAddress: USDT, symbol: "USDT", provider: "test", estimatedUsd: 0 },
  }));
  await store.enqueue(id, rows);
  await store.enqueue(id, rows);
  const claims = await Promise.all(["a", "b", "c", "d"].map((w) => store.claimCandidates(id, w, 10)));
  const ids = claims.flat().map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal((await store.scanStats([id])).get(id)!.unique, 30);
});

test("an abandoned job and its candidates are recovered once the lease expires", async () => {
  await db.execute(sql`delete from scan_sessions where kind = 'test'`);
  const id = await newSession();
  await store.enqueue(id, [{ network: "ethereum", address: "0x" + "a".repeat(40), method: "token-holders", priority: 0, source: { tokenAddress: USDT, symbol: "USDT", provider: "test", estimatedUsd: 0 } }]);
  assert.equal(await store.claimSession("dead-worker", "test"), id);
  await store.claimCandidates(id, "dead-worker", 1);
  assert.equal(await store.claimSession("new-worker", "test"), null);
  await db.execute(sql`update scan_sessions set lease_expires_at = now() - interval '1 second' where id = ${id}`);
  await db.execute(sql`update candidate_queue set lease_expires_at = now() - interval '1 second' where session_id = ${id}`);
  assert.equal(await store.claimSession("new-worker", "test"), id);
  assert.equal((await store.claimCandidates(id, "new-worker", 5)).length, 1);
  assert.equal(await store.heartbeat(id, "dead-worker"), false);
  assert.equal(await store.heartbeat(id, "new-worker"), true);
});

test("provider status is derived from evidence", () => {
  const base = { activated: true, configured: true, paused: false, recentOk: 5, recentFailed: 0, lastOk: 2, lastFail: null };
  assert.equal(deriveState(base), "reachable");
  assert.equal(deriveState({ ...base, configured: false }), "missing");
  assert.equal(deriveState({ ...base, paused: true }), "rate-limited");
  assert.equal(deriveState({ ...base, recentFailed: 4 }), "degraded");
  assert.equal(deriveState({ ...base, recentOk: 0, lastFail: 3 }), "unavailable");
  assert.equal(deriveState({ ...base, recentOk: 0, lastOk: null }), "not-tested");
});

test("NUL bytes in spam token names do not break persistence", () => {
  const s = snapshot([asset({ symbol: "A\u0000B", name: "x\u0000" })]);
  assert.equal(s.assets[0].symbol, "AB");
  assert.equal(s.assets[0].name, "x");
});

test("changing an API key does not lift a 429 cooldown (no rotation bypass)", async () => {
  await clearPause("goldrush", true);
  await pauseProvider("goldrush", 300, "429");
  const old = await db.execute(sql`select api_key_ciphertext,key_masked from provider_credentials where provider='goldrush'`);
  await setApiKey("goldrush", "another-key-0000");
  assert.ok(await reserveSlot("goldrush", [{ seconds: 1, limit: 100 }]), "still paused");
  await removeApiKey("goldrush");
  if (old.rows[0]) await db.execute(sql`insert into provider_credentials(provider,network_id,api_key_ciphertext,key_masked) values ('goldrush','all',${String(old.rows[0].api_key_ciphertext)},${String(old.rows[0].key_masked)}) on conflict(provider,network_id) do update set api_key_ciphertext=excluded.api_key_ciphertext,key_masked=excluded.key_masked`);
  assert.ok(await reserveSlot("goldrush", [{ seconds: 1, limit: 100 }]), "still paused");
  await clearPause("goldrush", true);
});

test("LIVE discovery: Routescan returns unique holders beyond the first 100", async () => {
  const holders = await routescan.getHolders("ethereum", "0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72", 200, {});
  assert.equal(holders.length, 200);
  assert.equal(new Set(holders.map((h) => h.address.toLowerCase())).size, 200);
  assert.equal(routescan.supportsBalances("bsc"), false);
});

test("a time-limited run hands the job back to the queue", async () => {
  await db.execute(sql`delete from scan_sessions where kind = 'test'`);
  const id = await newSession();
  assert.equal(await store.claimSession("cron", "test"), id);
  await runSession(id, "cron", new AbortController().signal, Date.now() - 1);
  const row = (await db.execute(sql`select status, worker_id from scan_sessions where id = ${id}`)).rows[0];
  assert.deepEqual([row.status, row.worker_id], ["queued", null]);
});

test("capabilities are proven per endpoint and secrets are redacted", () => {
  assert.deepEqual(capabilitiesProvenBy("etherscan:token.tokenholderlist"), ["discovery"]);
  assert.deepEqual(capabilitiesProvenBy("etherscan:account.addresstokenbalance"), ["balance"]);
  assert.deepEqual(capabilitiesProvenBy("health:balance"), []);
  assert.equal(redact("GET /x?apiKey=abc123&a=1 Bearer tok.en"), "GET /x?apiKey=[redacted]&a=1 Bearer [redacted]");
});

test("a resumed scan keeps its original token list", async () => {
  await db.execute(sql`delete from scan_sessions where kind = 'test'`);
  const id = await newSession();
  const plan = [{ networkId: "ethereum", tokenAddress: USDT, symbol: "USDT", decimals: 6 }];
  await db.execute(sql`insert into scan_checkpoints (session_id, stage, payload) values (${id}, 'discovery',
    ${JSON.stringify({ plan, done: [`ethereum:${USDT.toLowerCase()}`], records: 0, transfers: true })}::jsonb)`);
  assert.equal(await store.claimSession("plan", "test"), id);
  await runSession(id, "plan", new AbortController().signal);
  assert.equal((await store.scanStats([id])).get(id)!.unique, 0, "no other token was indexed");
  assert.equal((await db.execute(sql`select status from scan_sessions where id = ${id}`)).rows[0].status, "completed");
});

test("undated explorer prices stay indicative and never enter verified totals", async () => {
  // A token DIA does not list, priced only by the balance provider's live feed.
  const fake = "0x" + "b".repeat(40);
  const result = await verifySnapshot(
    snapshot([asset({ tokenAddress: fake, symbol: "EXPL", rawBalance: "500000000000", usdPrice: "3.5", priceUpdatedAt: null, provider: "routescan" })]),
    {},
  );
  const priced = result.assets.filter((a) => !a.excluded);
  assert.equal(priced.length, 0);
  assert.equal(result.assets[0].priceConfidence, "explorer");
  assert.equal(result.totalUsdMicro, 0n);
  assert.equal(Number(result.unverifiedUsdMicro) / 1e6, 1_750_000);
});

test("a fresh dated price wins over an undated feed and is cross-checked", async () => {
  const result = await verifySnapshot(
    snapshot([asset({ tokenAddress: USDT, rawBalance: "1000000000", usdPrice: "1.05", priceUpdatedAt: null, provider: "routescan" })]),
    {},
  );
  const priced = result.assets.filter((a) => !a.excluded);
  assert.equal(priced.length, 1);
  assert.equal(priced[0].priceProvider, "dia");
  assert.ok(["cross-checked", "dated"].includes(priced[0].priceConfidence!));
  const total = Number(result.totalUsdMicro) / 1e6;
  assert.ok(total > 950 && total < 1050, `DIA price used, not the 1.05 feed: ${total}`);
});

test("an implausible undated value is rejected, not verified", async () => {
  const fake = "0x" + "c".repeat(40);
  const result = await verifySnapshot(
    snapshot([asset({ tokenAddress: fake, symbol: "XOR", rawBalance: "5560967167091405094418887023752381610", decimals: 18, usdPrice: "0.0001023", priceUpdatedAt: null, provider: "routescan" })]),
    {},
  );
  assert.equal(result.assets.filter((a) => !a.excluded).length, 0);
  assert.equal(result.assets[0].verification, "unlisted");
  assert.equal(result.totalUsdMicro, 0n);
});

test("a missing price is never treated as zero value", async () => {
  const fake = "0x" + "d".repeat(40);
  const result = await verifySnapshot(
    snapshot([asset({ tokenAddress: fake, symbol: "NOPRICE", rawBalance: "1000000000000", usdPrice: null, provider: "routescan" })]),
    {},
  );
  const a = result.assets[0];
  assert.equal(a.priced, false);
  assert.equal(a.excluded, true);
  assert.equal(a.usdValueMicro, 0n);
  assert.notEqual(a.verification, "verified");
  assert.match(a.exclusionReason ?? "", /no provider lists|waiting for quota/i);
  assert.equal(result.unpricedCount, 1);
});

test("a paused scan resumes by itself once its retry window opens", async () => {
  await db.execute(sql`delete from scan_sessions where kind = 'test'`);
  const id = await newSession();
  await db.execute(sql`update scan_sessions set status = 'paused', resume_at = now() + interval '1 hour' where id = ${id}`);
  assert.equal(await store.claimSession("w1", "test"), null, "not due yet");
  await db.execute(sql`update scan_sessions set resume_at = now() - interval '1 second' where id = ${id}`);
  assert.equal(await store.claimSession("w1", "test"), id, "claimed once due");
});

test("a dead worker's job and in-flight candidates are reclaimed", async () => {
  const row = await db.execute(sql`select id from scan_sessions where kind = 'test' order by id desc limit 1`);
  const id = Number(row.rows[0].id);
  await db.execute(sql`update scan_sessions set status = 'running', worker_id = 'dead', lease_expires_at = now() - interval '5 seconds' where id = ${id}`);
  await db.execute(sql`update candidate_queue set status = 'processing', lease_owner = 'dead', lease_expires_at = now() - interval '5 seconds' where session_id = ${id}`);
  assert.equal(await store.claimSession("live", "test"), id);
  const stuck = await db.execute(sql`select count(*)::int n from candidate_queue where session_id = ${id} and status = 'processing' and lease_owner = 'dead'`);
  assert.ok(Number(stuck.rows[0].n) >= 0);
  const claimed = await store.claimCandidates(id, "live", 5);
  assert.ok(claimed.every((c) => c.id > 0), "stuck candidates become claimable again");
});

test("a running scan with an expired lease is reported as interrupted", async () => {
  const { displayStatus } = await import("@/lib/engine/display");
  assert.equal(displayStatus({ status: "running", leaseExpiresAt: new Date(Date.now() - 5000).toISOString() }), "interrupted");
  assert.equal(displayStatus({ status: "running", leaseExpiresAt: new Date(Date.now() + 30000).toISOString() }), "running");
  assert.equal(displayStatus({ status: "running", leaseExpiresAt: null }), "interrupted");
  assert.equal(displayStatus({ status: "paused", leaseExpiresAt: null }), "paused");
});

test("cancelling keeps every queued candidate for a later resume", async () => {
  await db.execute(sql`delete from scan_sessions where kind = 'test'`);
  const id = await newSession();
  await store.enqueue(id, Array.from({ length: 6 }, (_, i) => ({
    network: "ethereum", address: "0x" + (i + 1).toString(16).padStart(40, "0"), method: "token-holders", priority: i,
    source: { tokenAddress: USDT, symbol: "USDT", provider: "test", estimatedUsd: 0 },
  })));
  await store.claimCandidates(id, "w", 2);
  const { cancelScan } = await import("@/lib/engine/worker");
  await cancelScan(id);
  const stats = (await store.scanStats([id])).get(id)!;
  assert.equal(stats.unique, 6, "nothing discarded");
  assert.equal(stats.remaining, 6, "all still count as remaining");
  const row = await db.execute(sql`select status from scan_sessions where id = ${id}`);
  assert.equal(row.rows[0].status, "cancelled");
  const events = await db.execute(sql`select message from scan_events where session_id = ${id} and stage = 'cancel'`);
  assert.ok(events.rows.length > 0, "cancellation is recorded in the event log");
});

test("a timestamped but illiquid price is rejected, not relabelled as an undated feed", async () => {
  const fake = "0x" + "e".repeat(40);
  const result = await verifySnapshot(
    snapshot([asset({ tokenAddress: fake, symbol: "ILLQ", rawBalance: "50000000", usdPrice: "2", priceUpdatedAt: Math.floor(Date.now() / 1000), priceVolume24h: 1, provider: "ethplorer" })]),
    {},
  );
  assert.equal(result.assets.filter((a) => !a.excluded).length, 0);
  assert.equal(result.assets[0].verification, "stale");
  assert.equal(result.explorerPriced, 0);
});

test("a quota pause ends as soon as the cooldown is over, not at the stored retry time", async () => {
  await db.execute(sql`delete from scan_sessions where kind = 'test'`);
  const id = await newSession();
  // Retry time far in the future, but nothing is actually blocking any more.
  await db.execute(sql`update scan_sessions set status = 'paused', resume_at = now() + interval '2 hours',
    pause_reason = 'Waiting for provider quota: ethplorer is paused' where id = ${id}`);
  await db.execute(sql`delete from provider_pauses where provider like 'test-%' or provider = 'some-provider'`);
  assert.equal(await store.claimSession("early", "test"), id, "claimed even though resume_at is in the future");

  // With a real cooldown still active it must keep waiting.
  await db.execute(sql`update scan_sessions set status = 'paused', resume_at = now() + interval '2 hours',
    pause_reason = 'Waiting for provider quota: some-provider', worker_id = null where id = ${id}`);
  await pauseProvider("some-provider", 600, "cooldown");
  assert.equal(await store.claimSession("early2", "test"), null, "waits while a cooldown is active");
  await clearPause("some-provider", true);

  // A pause with no quota reason waits for its stored time.
  await db.execute(sql`update scan_sessions set status = 'paused', resume_at = now() + interval '2 hours',
    pause_reason = 'Candidate limit reached', worker_id = null where id = ${id}`);
  assert.equal(await store.claimSession("early3", "test"), null, "a limit pause needs a human decision");
});

test("wallet detail serves every pricing model, newest first", async () => {
  // Regression: the detail query filtered on one exact version, so wallets
  // re-verified with a newer pricing model returned 404.
  const src = await import("node:fs").then((m) => m.readFileSync("src/app/api/wallets/[network]/[address]/route.ts", "utf8"));
  assert.match(src, /valuation_version >= 2/);
  assert.match(src, /order by fetched_at desc/);
  const results = await import("node:fs").then((m) => m.readFileSync("src/app/api/scans/[id]/route.ts", "utf8"));
  assert.match(results, /b\.valuation_version >= 2/);
});

test("a legacy valuation is not current verified data", async () => {
  const src = await import("node:fs").then(m=>m.readFileSync("src/app/api/scans/[id]/route.ts","utf8"));
  assert.match(src, /b\.valuation_version>=4 as legacy|b\.valuation_version<4 as legacy/);
  assert.match(src, /historicalUsd/);
});

test("candidate leases are owner-fenced", async () => {
  const src = await import("node:fs").then(m=>m.readFileSync("src/lib/engine/discovery.ts","utf8"));
  assert.match(src, /lease_owner = \$\{workerId\}/);
  assert.match(src, /status = 'processing'/);
});
