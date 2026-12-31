import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { reserveSlot } from "@/lib/providers/limiter";

/**
 * Single-administrator authentication. The password comes from ADMIN_PASSWORD;
 * without one, every admin surface stays closed. Sessions are random tokens,
 * stored only as hashes, so they can be revoked.
 */

export const ADMIN_COOKIE = "rws_admin";
const SESSION_SECONDS = 12 * 3600;

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function password(): string | null {
  const value = process.env.ADMIN_PASSWORD ?? "";
  return value.length >= 12 ? value : null;
}

export const adminConfigured = () => password() !== null;

function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));
}

export async function sessionIsValid(token: string | undefined | null): Promise<boolean> {
  const secret = password();
  if (!secret || !token) return false;
  const found = await db.execute(sql`select 1 from admin_sessions
    where token_hash = ${sha256(token)} and password_fingerprint = ${sha256("fp:" + secret)} and expires_at > now()`);
  return found.rows.length > 0;
}

export function readCookie(request: Request): string | null {
  const match = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${ADMIN_COOKIE}=([a-f0-9]{64})`));
  return match?.[1] ?? null;
}

export const isAdmin = (request: Request) => sessionIsValid(readCookie(request));

/** Browsers always send Origin on POST/DELETE; it must be this site. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const host = new URL(origin).host;
    const forwarded = (request.headers.get("x-forwarded-host") ?? "").split(",")[0].trim();
    return host === request.headers.get("host") || (forwarded !== "" && host === forwarded);
  } catch {
    return false;
  }
}

/** Returns an error response unless the caller is a signed-in administrator. */
export async function requireAdmin(request: Request): Promise<Response | null> {
  const deny = (status: number, message: string) =>
    Response.json({ error: { message, code: "UNAUTHORIZED" } }, { status, headers: { "Cache-Control": "no-store" } });
  if (!(await isAdmin(request))) return deny(401, "Administrator sign-in required.");
  if (!["GET", "HEAD"].includes(request.method) && !sameOrigin(request)) return deny(403, "Cross-origin request rejected.");
  return null;
}

/** Last X-Forwarded-For entry is the one added by the hosting proxy. */
export function clientIp(request: Request): string {
  if (process.env.TRUST_PROXY === "false") return "direct";
  return (request.headers.get("x-forwarded-for") ?? "").split(",").pop()?.trim().slice(0, 64) || "direct";
}

/** Persistent throttle: per caller and across all callers. True when allowed. */
export async function throttle(name: string, request: Request, perIp: number, global: number, seconds: number) {
  const mine = await reserveSlot(`throttle:${name}:${clientIp(request)}`, [{ seconds, limit: perIp }]);
  if (mine) return false;
  return !(await reserveSlot(`throttle:${name}`, [{ seconds, limit: global }]));
}

export async function login(attempt: string): Promise<string | null> {
  const secret = password();
  if (!secret || !safeEqual(attempt, secret)) return null;
  const token = randomBytes(32).toString("hex");
  await db.execute(sql`delete from admin_sessions where expires_at < now()`);
  await db.execute(sql`insert into admin_sessions (token_hash, password_fingerprint, expires_at)
    values (${sha256(token)}, ${sha256("fp:" + secret)}, now() + make_interval(secs => ${SESSION_SECONDS}))`);
  return token;
}

export async function logout(token: string | null): Promise<void> {
  if (token) await db.execute(sql`delete from admin_sessions where token_hash = ${sha256(token)}`);
}

/** SameSite=None + Partitioned keeps sign-in working inside an embedded preview; CSRF is stopped by the Origin check. */
export function sessionCookie(request: Request, token: string | null): string {
  const https = request.headers.get("x-forwarded-proto") === "https" || request.url.startsWith("https:");
  const site = https ? "Secure; SameSite=None; Partitioned" : "SameSite=Lax";
  return `${ADMIN_COOKIE}=${token ?? ""}; Path=/; HttpOnly; ${site}; Max-Age=${token ? SESSION_SECONDS : 0}`;
}
