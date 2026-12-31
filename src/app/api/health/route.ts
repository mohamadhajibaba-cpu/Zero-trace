import { db } from "@/db";
import { sql } from "drizzle-orm";
import { getApiKey } from "@/lib/providers/credentials";
import { json } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  let ok = true;
  try {
    await db.execute(sql`select 1`);
  } catch {
    ok = false;
  }
  const discoveryReady = Boolean(await getApiKey("ethplorer").catch(() => null));
  return json({ ok, discoveryReady, readOnly: true }, ok ? 200 : 500);
}
