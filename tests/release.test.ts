import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyWallet } from "@/lib/providers/valuation";

test("normal scan GETs never call the worker", () => {
  for (const f of ["src/app/api/scans/route.ts", "src/app/api/scans/[id]/route.ts"]) {
    const src = readFileSync(f, "utf8");
    const get = src.slice(src.indexOf("export async function GET"), src.indexOf("export async function POST"));
    assert.doesNotMatch(get, /\btick\s*\(/);
  }
});

test("unknown prices cannot prove a wallet is below minimum", () => {
  assert.equal(classifyWallet({ verifiedUsd: 5, unverifiedUsd: 0, unpricedCount: 1, truncated: false, deferred: false, min: 100000, max: 500000 }).outcome, "incomplete");
  assert.equal(classifyWallet({ verifiedUsd: 200000, unverifiedUsd: 0, unpricedCount: 1, truncated: false, deferred: false, min: 100000, max: 500000 }).outcome, "qualifying");
});

test("release archive does not include secrets", () => {
  const example = readFileSync(".env.example", "utf8");
  assert.match(example, /ADMIN_PASSWORD=/);
  assert.match(example, /CRON_SECRET=/);
  assert.doesNotMatch(example, /ADMIN_PASSWORD=.{12,}/);
  assert.doesNotMatch(example, /CRON_SECRET=.{16,}/);
});

test("release migration preserves existing history and adds snapshot columns", () => {
  const sql = readFileSync("migrations/0001_release.sql", "utf8");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS raw_balance/);
  assert.match(sql, /DROP INDEX IF EXISTS wallet_balances_wallet_session_idx/);
  assert.doesNotMatch(sql, /DROP TABLE|DELETE FROM/);
});

test("worker endpoint is POST-only and authenticated", () => {
  const src = readFileSync("src/app/api/worker/tick/route.ts", "utf8");
  assert.match(src, /export async function POST/);
  assert.doesNotMatch(src, /export async function GET/);
  assert.match(src, /CRON_SECRET/);
  assert.match(src, /timingSafeEqual/);
});
