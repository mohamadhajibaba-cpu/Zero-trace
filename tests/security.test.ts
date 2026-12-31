/**
 * Black-box security tests against the running production server (port 3000)
 * plus the real database. Run after the preview is up:
 *   npx tsx --conditions=react-server --test tests/security.test.ts
 */
import "dotenv/config";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { login, sessionIsValid, sha256 } from "@/lib/auth";

const BASE = "http://127.0.0.1:3000";
const PASSWORD = process.env.ADMIN_PASSWORD!;
const CANARY = "canary-secret-7f3a91c2d5e8";
const created: number[] = [];
let cookie = "";
let previousHelius: { api_key_ciphertext: string; key_masked: string } | null = null;
/** Without ADMIN_PASSWORD the admin area is closed on purpose: sign-in is impossible. */
const hasPassword = Boolean(PASSWORD && PASSWORD.length >= 12);

const clearThrottles = () => db.execute(sql`delete from rate_reservations where provider like 'throttle:%203.0.113.10%' or provider like 'throttle:%198.51.100.7%' or provider like 'throttle:%192.0.2.44%'`);
before(async () => {
  await clearThrottles();
  const r = await db.execute(sql`select api_key_ciphertext,key_masked from provider_credentials where provider='helius'`);
  previousHelius = r.rows[0] as typeof previousHelius ?? null;
});
after(async () => {
  for (const id of created) await db.execute(sql`delete from scan_sessions where id = ${id}`);
  if (previousHelius) await db.execute(sql`insert into provider_credentials(provider,network_id,api_key_ciphertext,key_masked) values ('helius','all',${previousHelius.api_key_ciphertext},${previousHelius.key_masked}) on conflict(provider,network_id) do update set api_key_ciphertext=excluded.api_key_ciphertext,key_masked=excluded.key_masked`);
  else await db.execute(sql`delete from provider_credentials where provider = 'helius'`);
  await clearThrottles();
  await pool.end();
});

const call = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; origin?: string | null; ip?: string } = {}) =>
  fetch(BASE + path, {
    method: init.method ?? "GET",
    redirect: "manual",
    body: init.body ? JSON.stringify(init.body) : undefined,
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": init.ip ?? "203.0.113.10",
      ...(init.origin === null ? {} : { origin: init.origin ?? BASE }),
      ...init.headers,
    },
  });

const ADMIN_CALLS: Array<[string, string]> = [
  ["GET", "/api/providers"], ["POST", "/api/providers"], ["POST", "/api/providers/dia"], ["DELETE", "/api/providers/ethplorer"],
  ["GET", "/api/diagnostics"], ["GET", "/api/settings"], ["POST", "/api/settings"],
  ["GET", "/api/tokens"], ["POST", "/api/tokens"], ["DELETE", "/api/tokens?id=1"], ["DELETE", "/api/scans/8"],
];

test("every admin API rejects anonymous and forged sessions", async () => {
  for (const [method, path] of ADMIN_CALLS) {
    for (const headers of [{}, { cookie: `rws_admin=${"a".repeat(64)}` }] as Record<string, string>[]) {
      const response = await call(path, { method, headers, body: method === "POST" ? {} : undefined });
      assert.equal(response.status, 401, `${method} ${path}`);
    }
  }
});

test("admin pages redirect anonymous visitors on the server", async () => {
  for (const path of ["/providers", "/diagnostics"]) {
    const response = await call(path);
    assert.equal(response.status, 307, path);
    assert.match(response.headers.get("location")!, /\/admin\/login/);
  }
  assert.equal((await call("/")).status, 200, "scanner stays public");
});

test("sign-in: wrong password, cross-origin and brute force are refused", async (t) => {
  if (!hasPassword) return t.skip("ADMIN_PASSWORD is not set: admin access is closed by design");
  const attempt = (password: string, origin?: string) => call("/api/admin/session", { method: "POST", body: { password }, origin, ip: "198.51.100.7" });
  assert.equal((await attempt(PASSWORD, "https://evil.example")).status, 403);
  for (let i = 0; i < 5; i++) assert.equal((await attempt("wrong-password-123")).status, 401);
  assert.equal((await attempt(PASSWORD)).status, 429);
});

test("sign-in works; CSRF is blocked; the cookie is HttpOnly", async (t) => {
  if (!hasPassword) return t.skip("ADMIN_PASSWORD is not set: admin access is closed by design");
  const response = await call("/api/admin/session", { method: "POST", body: { password: PASSWORD } });
  assert.equal(response.status, 200);
  const header = response.headers.get("set-cookie")!;
  assert.match(header, /HttpOnly/);
  cookie = header.split(";")[0];
  assert.equal((await call("/api/providers", { headers: { cookie } })).status, 200);
  assert.equal((await call("/diagnostics", { headers: { cookie } })).status, 200);
  const change = { method: "POST", body: { dailyBudget: 1 }, headers: { cookie } };
  assert.equal((await call("/api/settings", { ...change, origin: "https://evil.example" })).status, 403);
  assert.equal((await call("/api/settings", { ...change, origin: null })).status, 403);
});

test("secrets never appear in any response and are encrypted at rest", async (t) => {
  if (!hasPassword) return t.skip("ADMIN_PASSWORD is not set: admin access is closed by design");
  const save = await call("/api/providers", { method: "POST", headers: { cookie }, body: { provider: "helius", apiKey: CANARY } });
  assert.equal(save.status, 200);
  const stored = await db.execute(sql`select api_key_ciphertext as c from provider_credentials where provider = 'helius'`);
  assert.ok(!String(stored.rows[0].c).includes(CANARY));
  const paths = ["/", "/scans", "/api/config", "/api/status", "/api/health", "/api/scans", "/api/scans/8", "/api/scans/8/candidates",
    "/api/admin/session", "/providers", "/diagnostics", "/api/providers", "/api/diagnostics", "/api/settings"];
  for (const path of paths) {
    for (const headers of [{}, { cookie }] as Record<string, string>[]) {
      const text = await (await call(path, { headers })).text();
      for (const secret of [CANARY, PASSWORD, process.env.DATABASE_URL!]) assert.ok(!text.includes(secret), `secret in ${path}`);
    }
  }
  await call("/api/providers/helius", { method: "DELETE", headers: { cookie } });
});

test("without a configured password the admin area stays closed", async (t) => {
  if (hasPassword) return t.skip("ADMIN_PASSWORD is configured");
  const session = await (await call("/api/admin/session")).json();
  assert.equal(session.configured, false);
  assert.equal(session.admin, false);
  assert.equal((await call("/api/admin/session", { method: "POST", body: { password: "anything" } })).status, 503);
});

test("public endpoints expose no administrative data", async () => {
  const config = await (await call("/api/config")).json();
  assert.equal(config.settings, undefined);
  const status = await (await call("/api/status")).text();
  assert.doesNotMatch(status, /keyMasked|lastError|quota/);
  assert.equal((await call("/api/worker/tick", { method: "POST" })).status, 404);
  const unknown = await call(`/api/wallets/ethereum/0x${"9".repeat(40)}`, { method: "POST" });
  assert.equal(unknown.status, 403, "not a free lookup proxy");
});

test("public scans: owner token, duplicate prevention, forced limits, throttle", async (t) => {
  const body = { minValue: 123_457, maxValue: 234_567, maxResults: 10, networks: ["ethereum"], holdersPerToken: 500, tokensPerNetwork: 20 };
  const start = () => call("/api/scans", { method: "POST", body, ip: "192.0.2.44" });
  const [a, b] = await Promise.all([start(), start()]);
  const results = [await a.json(), await b.json()];
  assert.equal(results[0].sessionId, results[1].sessionId, "identical concurrent requests create one scan");
  const owner = results.find((r) => !r.duplicate)!;
  const id = owner.sessionId as number;
  created.push(id);
  const detail = await (await call(`/api/scans/${id}`)).json();
  assert.ok(detail.session.config.holdersPerToken < 500 && detail.session.config.tokensPerNetwork < 20);

  const cancel = (headers: Record<string, string>, origin?: string) =>
    call(`/api/scans/${id}`, { method: "POST", body: { action: "cancel" }, headers, origin });
  assert.equal((await cancel({})).status, 403);
  assert.equal((await cancel({ "x-scan-token": "0".repeat(48) })).status, 403);
  assert.equal((await cancel({ "x-scan-token": owner.controlToken }, "https://evil.example")).status, 403);
  assert.equal((await start()).status, 202);
  assert.equal((await start()).status, 429, "fourth request within an hour");
  assert.equal((await cancel({ "x-scan-token": owner.controlToken })).status, 200);
  assert.equal((await call(`/api/scans/${id}`, { method: "DELETE" })).status, 401);
  assert.equal((await call(`/api/scans/${id}`, { method: "DELETE", headers: { cookie } })).status, 200);
});

test("signing out revokes the session; changing the password revokes all", async (t) => {
  if (!hasPassword) return t.skip("ADMIN_PASSWORD is not set: admin access is closed by design");
  await call("/api/admin/session", { method: "DELETE", headers: { cookie } });
  assert.equal((await call("/api/providers", { headers: { cookie } })).status, 401);
  const token = (await login(PASSWORD))!;
  assert.equal(await sessionIsValid(token), true);
  process.env.ADMIN_PASSWORD = "a-different-password-42";
  assert.equal(await sessionIsValid(token), false);
  process.env.ADMIN_PASSWORD = "short";
  assert.equal(await login("short"), null, "weak passwords keep admin closed");
  process.env.ADMIN_PASSWORD = PASSWORD;
  await db.execute(sql`delete from admin_sessions where token_hash=${sha256(token)}`);
});

test("the worker tick endpoint needs CRON_SECRET and is hidden without it", async () => {
  const secret = process.env.CRON_SECRET ?? "";
  const tick = (auth?: string) =>
    call("/api/worker/tick", { method: "POST", headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  assert.equal((await tick()).status, 404, "no credential: indistinguishable from missing");
  assert.equal((await tick("wrong-secret-value")).status, 404);
  if (secret.length >= 16) {
    const ok = await tick(secret);
    assert.equal(ok.status, 200, "correct secret advances the queue");
  }
});

test("security headers are set and no server framework is advertised", async () => {
  const response = await call("/");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-powered-by"), null);
});
