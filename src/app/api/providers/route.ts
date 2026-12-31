import { requireAdmin } from "@/lib/auth";
import { PROVIDERS, type ProviderId } from "@/lib/config";
import { ensureSeeded } from "@/lib/db/seed";
import { apiError, errorFromUnknown, json, logApiError, readBody } from "@/lib/api";
import { setApiKey } from "@/lib/providers/credentials";
import { getProviderStatuses } from "@/lib/providers/status";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    await ensureSeeded();
    return json({ providers: await getProviderStatuses() });
  } catch (error) {
    logApiError("providers", error);
    return errorFromUnknown(error);
  }
}

export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const body = await readBody(request);
    const provider = String(body.provider ?? "");
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!PROVIDERS.some((item) => item.id === provider)) return apiError("Unknown provider", 400);
    if (!apiKey || apiKey.length > 512) return apiError("A valid API key is required", 400);
    await ensureSeeded();
    await setApiKey(provider as ProviderId, apiKey);
    return json({ ok: true });
  } catch (error) {
    logApiError("providers:save", error);
    return errorFromUnknown(error);
  }
}
