import type { NetworkId, ProviderId } from "@/lib/config";

/**
 * Independent capability model for every provider.
 *
 * A provider is only marked active for a capability that has passed a real API
 * test. Static declarations describe the documented free tier; runtime health
 * and endpoint availability are recorded separately in provider_capabilities.
 */

export type EndpointAvailability =
  | "verified"
  | "requires-key"
  | "blocked"
  | "unavailable"
  | "not-tested";

export type HealthStatus =
  | "healthy"
  | "degraded"
  | "unhealthy"
  | "not-configured"
  | "unknown";

export interface FreeTierLimits {
  requestsPerSecond: number | null;
  requestsPerMinute: number | null;
  requestsPerHour: number | null;
  requestsPerDay: number | null;
  requestsPerMonth: number | null;
  notes: string;
}

export interface CapabilityDeclaration {
  provider: ProviderId;
  name: string;
  category: "discovery" | "balance" | "pricing" | "multichain";
  discovery_supported: boolean;
  balance_supported: boolean;
  pricing_supported: boolean;
  supported_chains: NetworkId[];
  free_tier_limits: FreeTierLimits;
  requires_api_key: boolean;
  requires_registration: boolean;
  requires_payment_method: boolean;
  attribution_required: boolean;
  endpoint_availability: EndpointAvailability;
  health_status: HealthStatus;
  activation_note: string;
  docs_url: string;
}

export const CAPABILITY_DECLARATIONS: Record<ProviderId, CapabilityDeclaration> = {
  ethplorer: {
    provider: "ethplorer",
    name: "Ethplorer",
    category: "multichain",
    discovery_supported: true,
    balance_supported: true,
    pricing_supported: true,
    supported_chains: ["ethereum", "bsc"],
    free_tier_limits: {
      requestsPerSecond: 10,
      requestsPerMinute: 300,
      requestsPerHour: 3600,
      requestsPerDay: 100000,
      requestsPerMonth: null,
      notes:
        "Personal key: 10 req/s. Shared freekey: 2 req/s, 20/min, 100/hour, 1000/day. Attribution required.",
    },
    requires_api_key: true,
    requires_registration: true,
    requires_payment_method: false,
    attribution_required: true,
    endpoint_availability: "verified",
    health_status: "healthy",
    activation_note: "Active for Ethereum and BNB Chain with a personal or freekey.",
    docs_url: "https://github.com/EverexIO/Ethplorer/wiki/ethplorer-api",
  },
  routescan: {
    provider: "routescan",
    name: "Routescan",
    category: "multichain",
    discovery_supported: true,
    balance_supported: true,
    pricing_supported: false,
    supported_chains: ["ethereum"],
    free_tier_limits: {
      requestsPerSecond: 2,
      requestsPerMinute: 120,
      requestsPerHour: 7200,
      requestsPerDay: 10000,
      requestsPerMonth: null,
      notes:
        "Keyless: 2 req/s, 10,000 calls/day. Free registered key: 5 req/s, 100,000 calls/day. Attribution required.",
    },
    requires_api_key: false,
    requires_registration: false,
    requires_payment_method: false,
    attribution_required: true,
    endpoint_availability: "verified",
    health_status: "healthy",
    activation_note:
      "Keyless free tier verified on Ethereum (chain 1). BSC (chain 56) returns 'chain not supported' and is disabled dynamically.",
    docs_url: "https://docs.routescan.io/",
  },
  blockscout: {
    provider: "blockscout",
    name: "Blockscout",
    category: "multichain",
    discovery_supported: true,
    balance_supported: true,
    pricing_supported: false,
    supported_chains: ["ethereum", "bsc"],
    free_tier_limits: {
      requestsPerSecond: 5,
      requestsPerMinute: 300,
      requestsPerHour: 3600,
      requestsPerDay: 50000,
      requestsPerMonth: null,
      notes:
        "Free API key plan. Keyless access to api.blockscout.com returns HTTP 402; public instances are Cloudflare-protected.",
    },
    requires_api_key: true,
    requires_registration: true,
    requires_payment_method: false,
    attribution_required: false,
    endpoint_availability: "requires-key",
    health_status: "not-configured",
    activation_note:
      "Disabled until a free API key is configured. Keyless discovery is blocked (HTTP 402) and is never faked.",
    docs_url: "https://docs.blockscout.com/",
  },
  etherscan: {
    provider: "etherscan",
    name: "Etherscan",
    category: "balance",
    discovery_supported: false,
    balance_supported: true,
    pricing_supported: false,
    supported_chains: ["ethereum"],
    free_tier_limits: {
      requestsPerSecond: 3,
      requestsPerMinute: 180,
      requestsPerHour: 3600,
      requestsPerDay: 100000,
      requestsPerMonth: null,
      notes: "Free API key: 3 req/s, 100,000 calls/day. BNB Chain requires paid access and is disabled.",
    },
    requires_api_key: true,
    requires_registration: true,
    requires_payment_method: false,
    attribution_required: true,
    endpoint_availability: "requires-key",
    health_status: "not-configured",
    activation_note:
      "Optional balance verifier. Never required; only enabled when a free key is explicitly configured.",
    docs_url: "https://docs.etherscan.io/",
  },
  alchemy: {
    provider: "alchemy",
    name: "Alchemy",
    category: "balance",
    discovery_supported: false,
    balance_supported: true,
    pricing_supported: false,
    supported_chains: ["ethereum", "bsc", "polygon", "arbitrum", "base", "optimism", "avalanche"],
    free_tier_limits: {
      requestsPerSecond: 12,
      requestsPerMinute: 720,
      requestsPerHour: 43200,
      requestsPerDay: 100000,
      requestsPerMonth: null,
      notes: "Free plan: 12 req/s, 100k compute units/day. No credit card required.",
    },
    requires_api_key: true,
    requires_registration: true,
    requires_payment_method: false,
    attribution_required: false,
    endpoint_availability: "requires-key",
    health_status: "not-configured",
    activation_note: "Optional multi-chain balance verifier. Never required.",
    docs_url: "https://www.alchemy.com/docs/reference/portfolio-apis",
  },
  helius: {
    provider: "helius",
    name: "Helius",
    category: "balance",
    discovery_supported: false,
    balance_supported: true,
    pricing_supported: false,
    supported_chains: ["solana"],
    free_tier_limits: {
      requestsPerSecond: 10,
      requestsPerMinute: 600,
      requestsPerHour: 36000,
      requestsPerDay: 100000,
      requestsPerMonth: 1000000,
      notes: "Free plan: 10 req/s, 1M credits/month. No credit card required. Balance-only.",
    },
    requires_api_key: true,
    requires_registration: true,
    requires_payment_method: false,
    attribution_required: false,
    endpoint_availability: "requires-key",
    health_status: "not-configured",
    activation_note:
      "Solana balance verification prepared. Solana discovery remains disabled: no token-holder index.",
    docs_url: "https://docs.helius.dev/blockchain-data/digital-asset-standard-das",
  },
  dia: {
    provider: "dia",
    name: "DIA",
    category: "pricing",
    discovery_supported: false,
    balance_supported: false,
    pricing_supported: true,
    supported_chains: ["ethereum", "bsc"],
    free_tier_limits: {
      requestsPerSecond: null,
      requestsPerMinute: 60,
      requestsPerHour: 3600,
      requestsPerDay: null,
      requestsPerMonth: null,
      notes:
        "No API key, no registration, no credit card. Rate limits apply. Hosted v1 API documented as deprecated.",
    },
    requires_api_key: false,
    requires_registration: false,
    requires_payment_method: false,
    attribution_required: true,
    endpoint_availability: "verified",
    health_status: "healthy",
    activation_note:
      "Primary pricing source. Verified keyless on Ethereum (token + native). BSC coverage is partial; missing prices are rejected.",
    docs_url: "https://www.diadata.org/docs/reference/apis/token-prices",
  },
  coingecko: {
    provider: "coingecko",
    name: "CoinGecko",
    category: "pricing",
    discovery_supported: false,
    balance_supported: false,
    pricing_supported: true,
    supported_chains: ["ethereum"],
    free_tier_limits: {
      requestsPerSecond: null,
      requestsPerMinute: 100,
      requestsPerHour: 6000,
      requestsPerDay: null,
      requestsPerMonth: 10000,
      notes:
        "Keyless: ~10-30 req/min shared per IP. Demo key: 100 req/min, 10,000 credits/month. Attribution required.",
    },
    requires_api_key: false,
    requires_registration: false,
    requires_payment_method: false,
    attribution_required: true,
    endpoint_availability: "verified",
    health_status: "degraded",
    activation_note:
      "Optional independent cross-check. Keyless endpoints verified but throttled (HTTP 429). Demo key optional.",
    docs_url: "https://www.coingecko.com/en/api",
  },
  goldrush: {
    provider: "goldrush",
    name: "Goldrush",
    category: "multichain",
    discovery_supported: false,
    balance_supported: false,
    pricing_supported: false,
    supported_chains: [],
    free_tier_limits: {
      requestsPerSecond: null,
      requestsPerMinute: null,
      requestsPerHour: null,
      requestsPerDay: null,
      requestsPerMonth: null,
      notes: "Reserved slot. No free tier verified; not activated.",
    },
    requires_api_key: true,
    requires_registration: true,
    requires_payment_method: true,
    attribution_required: false,
    endpoint_availability: "unavailable",
    health_status: "unknown",
    activation_note: "Reserved adapter slot. Not activated; no requests are sent.",
    docs_url: "https://docs.goldrush.dev/",
  },
};

export function getCapability(provider: ProviderId): CapabilityDeclaration {
  return CAPABILITY_DECLARATIONS[provider];
}

export function listCapabilities(): CapabilityDeclaration[] {
  return Object.values(CAPABILITY_DECLARATIONS);
}

/** Providers that can discover candidate wallets. */
export function discoveryProviders(): ProviderId[] {
  return listCapabilities()
    .filter((capability) => capability.discovery_supported)
    .map((capability) => capability.provider);
}

/** Providers that can verify wallet balances. */
export function balanceProviders(): ProviderId[] {
  return listCapabilities()
    .filter((capability) => capability.balance_supported)
    .map((capability) => capability.provider);
}

/** Providers that can price a token. */
export function pricingProviders(): ProviderId[] {
  return listCapabilities()
    .filter((capability) => capability.pricing_supported)
    .map((capability) => capability.provider);
}
