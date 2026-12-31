import { ensureSeeded } from "@/lib/db/seed";
import { errorFromUnknown, json } from "@/lib/api";
import { getProviderStatuses } from "@/lib/providers/status";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Public provider health: names, states and verified capabilities only. */
export async function GET() {
  try {
    await ensureSeeded();
    const providers = (await getProviderStatuses())
      .filter((p) => p.state !== "missing" && p.state !== "disabled" && p.state !== "not-tested")
      .map((p) => ({ id: p.id, name: p.name, state: p.state, until: p.pause?.until ?? null, verified: p.verified }));
    return json({ providers });
  } catch (error) {
    return errorFromUnknown(error);
  }
}
