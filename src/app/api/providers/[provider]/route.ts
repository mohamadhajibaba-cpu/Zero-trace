import { requireAdmin } from "@/lib/auth";
import { PROVIDERS, type ProviderId } from "@/lib/config";
import { ensureSeeded } from "@/lib/db/seed";
import { apiError, errorFromUnknown, json, logApiError } from "@/lib/api";
import { probeProvider } from "@/lib/providers";
import { removeApiKey } from "@/lib/providers/credentials";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface Context {
  params: Promise<{ provider: string }>;
}

const known = (value: string) => PROVIDERS.some((provider) => provider.id === value);

/** Real endpoint test. Uses one or two requests of the provider's quota. */
export async function POST(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const { provider } = await params;
  if (!known(provider)) return apiError("Unknown provider", 404);
  try {
    await ensureSeeded();
    return json({ health: await probeProvider(provider as ProviderId) });
  } catch (error) {
    logApiError("providers:test", error);
    return errorFromUnknown(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  const { provider } = await params;
  if (!known(provider)) return apiError("Unknown provider", 404);
  try {
    await removeApiKey(provider as ProviderId);
    return json({ ok: true });
  } catch (error) {
    return errorFromUnknown(error);
  }
}
