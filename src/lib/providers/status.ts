import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/db";
import { PROVIDERS } from "@/lib/config";
import { listCapabilities } from "./capabilities";
import { getApiKey, listCredentials } from "./credentials";
import { listPauses, windowsFor } from "./limiter";

/**
 * Provider status derived from real state: stored/env credentials, logged
 * requests and active cooldowns. Reading it never calls a provider.
 */

export type ProviderState = "missing" | "disabled" | "not-tested" | "reachable" | "degraded" | "rate-limited" | "unavailable";

export function deriveState(input: {
  activated: boolean;
  configured: boolean;
  paused: boolean;
  recentOk: number;
  recentFailed: number;
  lastOk: number | null;
  lastFail: number | null;
}): ProviderState {
  if (!input.activated) return "disabled";
  if (!input.configured) return "missing";
  if (input.paused) return "rate-limited";
  if (input.lastOk === null && input.lastFail === null) return "not-tested";
  if (input.lastOk === null || (input.lastFail !== null && input.lastFail > input.lastOk && input.recentOk === 0)) return "unavailable";
  if (input.recentFailed > 0 && input.recentFailed >= input.recentOk * 0.25) return "degraded";
  return "reachable";
}

export type Capability = "discovery" | "balance" | "pricing";

/** Which capability a logged endpoint actually proves. Health probes prove none. */
export function capabilitiesProvenBy(endpoint: string): Capability[] {
  if (/^getTopTokenHolders|tokenholderlist|getTokenHolders/.test(endpoint)) return ["discovery"];
  if (/^getAddressInfo/.test(endpoint)) return ["balance"];
  if (/addresstokenbalance|account\.tokenlist|portfolio|searchAssets/.test(endpoint)) return ["balance"];
  if (/^assetQuotation|^simple\/|^getTokenInfo/.test(endpoint)) return ["pricing"];
  return [];
}

export async function getProviderStatuses() {
  const [credentials, pauses, usage, reservations, proofs] = await Promise.all([
    listCredentials(),
    listPauses(),
    // 404 ("asset not listed") is a successful answer, not a failure.
    db.execute(sql`
      select provider,
        count(*) filter (where created_at > now() - interval '1 minute')::int as minute,
        count(*) filter (where created_at > now() - interval '1 hour')::int as hour,
        count(*) filter (where created_at > now() - interval '24 hours')::int as day,
        count(*) filter (where status = 'error' and status_code is distinct from 404 and created_at > now() - interval '24 hours')::int as errors,
        count(*) filter (where status = 'rate_limited' and created_at > now() - interval '24 hours')::int as limited,
        count(*) filter (where (status = 'success') and created_at > now() - interval '15 minutes')::int as recent_ok,
        count(*) filter (where status in ('error','rate_limited') and status_code is distinct from 404 and created_at > now() - interval '15 minutes')::int as recent_failed,
        max(created_at) filter (where status = 'success') as last_ok,
        max(created_at) filter (where status in ('error','rate_limited') and status_code is distinct from 404) as last_fail,
        (array_agg(error_message order by created_at desc) filter (where status in ('error','rate_limited') and status_code is distinct from 404))[1] as last_error
      from api_usage group by provider`),
    db.execute(sql`select provider, extract(epoch from now() - at)::float as age from rate_reservations where at > now() - interval '31 days'`),
    db.execute(sql`select distinct provider, network_id, split_part(endpoint, ':0x', 1) as endpoint from api_usage
      where status = 'success' and created_at > now() - interval '24 hours'`),
  ]);
  const ages = new Map<string, number[]>();
  for (const row of reservations.rows) {
    const list = ages.get(String(row.provider)) ?? [];
    list.push(Number(row.age));
    ages.set(String(row.provider), list);
  }
  const capabilities = listCapabilities();

  return Promise.all(
    PROVIDERS.map(async (info) => {
      const row = usage.rows.find((item) => item.provider === info.id);
      const credential = credentials.find((item) => item.provider === info.id);
      const capability = capabilities.find((item) => item.provider === info.id)!;
      const pause = pauses.find((item) => item.provider === info.id) ?? null;
      const configured = !info.requiresApiKey || Boolean(credential?.configured);
      const time = (value: unknown) => (value ? new Date(value as string).getTime() : null);
      const n = (key: string) => Number(row?.[key] ?? 0);
      const quota = windowsFor(info.id, await getApiKey(info.id)).map((window) => ({
        ...window,
        used: (ages.get(info.id) ?? []).filter((age) => age < window.seconds).length,
      }));
      const exhausted = quota.some((window) => window.seconds >= 3600 && window.used >= window.limit);
      const verified: Record<Capability, string[]> = { discovery: [], balance: [], pricing: [] };
      for (const proof of proofs.rows.filter((item) => item.provider === info.id)) {
        for (const kind of capabilitiesProvenBy(String(proof.endpoint))) {
          const network = String(proof.network_id);
          const declared = capability[`${kind}_supported`];
          if (declared && !verified[kind].includes(network)) verified[kind].push(network);
        }
      }
      return {
        verified,
        id: info.id,
        name: info.name,
        tagline: info.tagline,
        docsUrl: info.docsUrl,
        keyEnv: info.keyEnv,
        instructions: info.instructions,
        discovery: capability.discovery_supported,
        balance: capability.balance_supported,
        pricing: capability.pricing_supported,
        chains: capability.supported_chains,
        requiresKey: info.requiresApiKey,
        requiresPayment: info.requiresPaymentMethod,
        attribution: info.attributionRequired,
        freeTier: info.freeTier,
        note: capability.activation_note,
        hasKey: Boolean(credential?.configured),
        keyMasked: credential?.keyMasked ?? null,
        keySource: credential?.source ?? "none",
        state: deriveState({
          activated: info.id !== "goldrush",
          configured,
          paused: pause !== null || exhausted,
          recentOk: n("recent_ok"),
          recentFailed: n("recent_failed"),
          lastOk: time(row?.last_ok),
          lastFail: time(row?.last_fail),
        }),
        pause,
        quota,
        counts: { minute: n("minute"), hour: n("hour"), day: n("day"), errors: n("errors"), rateLimited: n("limited") },
        lastSuccessAt: row?.last_ok ? new Date(row.last_ok as string).toISOString() : null,
        lastError: (row?.last_error as string | null) ?? null,
      };
    }),
  );
}
