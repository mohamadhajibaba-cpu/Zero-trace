import { NETWORKS } from "@/lib/config";
import { getAppSettings, getTokenCountByNetwork } from "@/lib/db/queries";
import { ensureSeeded } from "@/lib/db/seed";
import { errorFromUnknown, json, logApiError } from "@/lib/api";
import { configureAdapters } from "@/lib/providers";
import { discoverySources } from "@/lib/providers/discovery";
import { getApiKey } from "@/lib/providers/credentials";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    await ensureSeeded();
    await configureAdapters();
    const [counts, settings, ethplorerKey] = await Promise.all([getTokenCountByNetwork(), getAppSettings(), getApiKey("ethplorer")]);
    const networks = await Promise.all(
      NETWORKS.map(async (network) => {
        const supported = network.id === "ethereum" || network.id === "bsc";
        const sources = supported ? (await discoverySources(network.id)).map((source) => source.id) : [];
        const balance = network.id === "ethereum" || (network.id === "bsc" && Boolean(ethplorerKey));
        return {
          id: network.id,
          name: network.name,
          shortName: network.shortName,
          color: network.color,
          notes: network.notes,
          tokenCount: counts[network.id] ?? 0,
          discoverySources: sources,
          available: supported && sources.length > 0 && balance,
          supported,
        };
      }),
    );
    return json({
      networks,
      // No secrets or administrative settings here: this response is public.
      publicScans: settings.publicScans,
      sharedKey: ethplorerKey === "freekey",
    });
  } catch (error) {
    logApiError("config", error);
    return errorFromUnknown(error);
  }
}
