import { apiError, json } from "@/lib/api";
import { sha256 } from "@/lib/auth";
import { tick } from "@/lib/engine/worker";
import { timingSafeEqual } from "crypto";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
/** A scheduler calls this explicitly. GETs never execute worker processing. */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (secret.length < 16 || !timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(secret)))) return apiError("Not found", 404, "NOT_FOUND");
  const available = await tick(Date.now() + 30000);
  return json({ ok: true, busy: !available, timestamp: new Date().toISOString() });
}
