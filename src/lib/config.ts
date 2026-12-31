/**
 * Static platform configuration.
 *
 * Discovery is only advertised for networks that have a real holder-indexing
 * source. Balance APIs alone never make a network "discoverable".
 */

export type NetworkId =
  | "ethereum"
  | "bsc"
  | "solana"
  | "polygon"
  | "arbitrum"
  | "base"
  | "optimism"
  | "avalanche"
  | "bitcoin"
  | "tron";

export type ProviderId =
  | "ethplorer"
  | "alchemy"
  | "helius"
  | "goldrush"
  | "blockscout"
  | "routescan"
  | "etherscan"
  | "dia"
  | "coingecko";

export type DiscoveryKind = "ethplorer-holders" | "unsupported";
export type BalanceKind = "ethplorer" | "alchemy" | "helius" | "unsupported";

export interface NetworkConfig {
  id: NetworkId;
  /** Numeric EVM chain id used by Routescan / Blockscout / Etherscan. */
  chainId?: number;
  name: string;
  shortName: string;
  nativeSymbol: string;
  nativeDecimals: number;
  discovery: DiscoveryKind;
  discoveryLabel: string;
  balance: BalanceKind;
  alchemyNetwork?: string;
  ethplorerBaseUrl?: string;
  explorerAddress: string;
  explorerTx: string;
  status: "active" | "planned";
  color: string;
  notes: string;
}

export const NETWORKS: NetworkConfig[] = [
  {
    id: "ethereum",
    chainId: 1,
    name: "Ethereum",
    shortName: "ETH",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    discovery: "ethplorer-holders",
    discoveryLabel: "Ethplorer getTopTokenHolders",
    balance: "ethplorer",
    alchemyNetwork: "eth-mainnet",
    ethplorerBaseUrl: "https://api.ethplorer.io",
    explorerAddress: "https://etherscan.io/address/{address}",
    explorerTx: "https://etherscan.io/tx/{tx}",
    status: "active",
    color: "#627eea",
    notes: "Holder-indexed discovery across verified ERC-20 contracts. Full balance + USD pricing.",
  },
  {
    id: "bsc",
    chainId: 56,
    name: "BNB Smart Chain",
    shortName: "BSC",
    nativeSymbol: "BNB",
    nativeDecimals: 18,
    discovery: "ethplorer-holders",
    discoveryLabel: "Binplorer getTopTokenHolders",
    balance: "ethplorer",
    alchemyNetwork: "bnb-mainnet",
    ethplorerBaseUrl: "https://api.binplorer.com",
    explorerAddress: "https://bscscan.com/address/{address}",
    explorerTx: "https://bscscan.com/tx/{tx}",
    status: "active",
    color: "#f0b90b",
    notes: "Holder-indexed discovery via Binplorer. BEP-20 balances and USD pricing.",
  },
  {
    id: "polygon",
    name: "Polygon",
    shortName: "POL",
    nativeSymbol: "POL",
    nativeDecimals: 18,
    discovery: "unsupported",
    discoveryLabel: "No holder-indexing source configured",
    balance: "alchemy",
    alchemyNetwork: "polygon-mainnet",
    explorerAddress: "https://polygonscan.com/address/{address}",
    explorerTx: "https://polygonscan.com/tx/{tx}",
    status: "planned",
    color: "#8247e5",
    notes: "Balance API only. Discovery requires a token-holder indexing provider.",
  },
  {
    id: "arbitrum",
    name: "Arbitrum One",
    shortName: "ARB",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    discovery: "unsupported",
    discoveryLabel: "No holder-indexing source configured",
    balance: "alchemy",
    alchemyNetwork: "arb-mainnet",
    explorerAddress: "https://arbiscan.io/address/{address}",
    explorerTx: "https://arbiscan.io/tx/{tx}",
    status: "planned",
    color: "#28a0f0",
    notes: "Balance API only. Discovery requires a token-holder indexing provider.",
  },
  {
    id: "base",
    name: "Base",
    shortName: "BASE",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    discovery: "unsupported",
    discoveryLabel: "No holder-indexing source configured",
    balance: "alchemy",
    alchemyNetwork: "base-mainnet",
    explorerAddress: "https://basescan.org/address/{address}",
    explorerTx: "https://basescan.org/tx/{tx}",
    status: "planned",
    color: "#0052ff",
    notes: "Balance API only. Discovery requires a token-holder indexing provider.",
  },
  {
    id: "optimism",
    name: "Optimism",
    shortName: "OP",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    discovery: "unsupported",
    discoveryLabel: "No holder-indexing source configured",
    balance: "alchemy",
    alchemyNetwork: "opt-mainnet",
    explorerAddress: "https://optimistic.etherscan.io/address/{address}",
    explorerTx: "https://optimistic.etherscan.io/tx/{tx}",
    status: "planned",
    color: "#ff0420",
    notes: "Balance API only. Discovery requires a token-holder indexing provider.",
  },
  {
    id: "avalanche",
    name: "Avalanche C-Chain",
    shortName: "AVAX",
    nativeSymbol: "AVAX",
    nativeDecimals: 18,
    discovery: "unsupported",
    discoveryLabel: "No holder-indexing source configured",
    balance: "alchemy",
    alchemyNetwork: "avalanche-mainnet",
    explorerAddress: "https://snowtrace.io/address/{address}",
    explorerTx: "https://snowtrace.io/tx/{tx}",
    status: "planned",
    color: "#e84142",
    notes: "Balance API only. Discovery requires a token-holder indexing provider.",
  },
  {
    id: "solana",
    name: "Solana",
    shortName: "SOL",
    nativeSymbol: "SOL",
    nativeDecimals: 9,
    discovery: "unsupported",
    discoveryLabel: "Requires a Solana token-holder index (Helius DAS is balance-only)",
    balance: "helius",
    explorerAddress: "https://solscan.io/account/{address}",
    explorerTx: "https://solscan.io/tx/{tx}",
    status: "planned",
    color: "#14f195",
    notes:
      "Helius DAS can verify balances but cannot enumerate wealthy wallets. A separate holder index is required.",
  },
  {
    id: "bitcoin",
    name: "Bitcoin",
    shortName: "BTC",
    nativeSymbol: "BTC",
    nativeDecimals: 8,
    discovery: "unsupported",
    discoveryLabel: "Requires a UTXO-based discovery adapter",
    balance: "unsupported",
    explorerAddress: "https://www.blockchain.com/explorer/addresses/btc/{address}",
    explorerTx: "https://www.blockchain.com/explorer/transactions/btc/{tx}",
    status: "planned",
    color: "#f7931a",
    notes: "UTXO model. Requires a dedicated rich-list / UTXO discovery adapter.",
  },
  {
    id: "tron",
    name: "TRON",
    shortName: "TRX",
    nativeSymbol: "TRX",
    nativeDecimals: 6,
    discovery: "unsupported",
    discoveryLabel: "Requires a TRON token-holder indexing provider",
    balance: "unsupported",
    explorerAddress: "https://tronscan.org/#/address/{address}",
    explorerTx: "https://tronscan.org/#/transaction/{tx}",
    status: "planned",
    color: "#ef0027",
    notes: "TRC-20 holder indexing is not configured. Balance verification is not activated.",
  },
];

export const NETWORK_MAP: Record<NetworkId, NetworkConfig> = Object.fromEntries(
  NETWORKS.map((network) => [network.id, network]),
) as Record<NetworkId, NetworkConfig>;

export const DISCOVERABLE_NETWORKS = NETWORKS.filter((n) => n.discovery !== "unsupported");

export interface TokenSeed {
  network: NetworkId;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  priority: number;
}

/**
 * Verified, liquid, widely used token contracts. Discovery deliberately spans
 * multiple contracts per network so a single token's holder list cannot bias
 * the candidate set.
 */
export const TOKEN_SEEDS: TokenSeed[] = [
  { network: "ethereum", address: "0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32", symbol: "LDO", name: "Lido DAO", decimals: 18, priority: 0 },
  { network: "ethereum", address: "0xD533a949740bb3306d119CC777fa900bA034cd52", symbol: "CRV", name: "Curve DAO Token", decimals: 18, priority: 0 },
  // Mid-cap tokens whose top holders often sit in the $100k–$500k band.
  { network: "ethereum", address: "0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72", symbol: "ENS", name: "Ethereum Name Service", decimals: 18, priority: 0 },
  { network: "ethereum", address: "0x0D8775F648430679A709E98d2b0Cb6250d2887EF", symbol: "BAT", name: "Basic Attention Token", decimals: 18, priority: 0 },
  { network: "ethereum", address: "0xc00e94Cb662C3520282E6f5717214004A7f26888", symbol: "COMP", name: "Compound", decimals: 18, priority: 0 },
  { network: "ethereum", address: "0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2", symbol: "MKR", name: "Maker", decimals: 18, priority: 0 },
  // Ethereum
  { network: "ethereum", address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", symbol: "USDT", name: "Tether USD", decimals: 6, priority: 1 },
  { network: "ethereum", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", name: "USD Coin", decimals: 6, priority: 6 },
  { network: "ethereum", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", symbol: "WETH", name: "Wrapped Ether", decimals: 18, priority: 2 },
  { network: "ethereum", address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", symbol: "DAI", name: "Dai Stablecoin", decimals: 18, priority: 7 },
  { network: "ethereum", address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", symbol: "WBTC", name: "Wrapped BTC", decimals: 8, priority: 8 },
  { network: "ethereum", address: "0x514910771AF9Ca656af840dff83E8264EcF986CA", symbol: "LINK", name: "Chainlink", decimals: 18, priority: 3 },
  { network: "ethereum", address: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", symbol: "UNI", name: "Uniswap", decimals: 18, priority: 4 },
  { network: "ethereum", address: "0x7Fc66500c84A76Ad7e9c93437bfc5Ac33E2DDaE9", symbol: "AAVE", name: "Aave", decimals: 18, priority: 5 },
  { network: "ethereum", address: "0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE", symbol: "SHIB", name: "Shiba Inu", decimals: 18, priority: 9 },
  { network: "ethereum", address: "0x6982508145454Ce325dDbE47a25d4ec3d2311933", symbol: "PEPE", name: "Pepe", decimals: 18, priority: 10 },
  // BNB Smart Chain
  { network: "bsc", address: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT", name: "Tether USD (BEP-20)", decimals: 18, priority: 1 },
  { network: "bsc", address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", symbol: "USDC", name: "USD Coin (BEP-20)", decimals: 18, priority: 6 },
  { network: "bsc", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", symbol: "WBNB", name: "Wrapped BNB", decimals: 18, priority: 2 },
  { network: "bsc", address: "0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56", symbol: "BUSD", name: "Binance USD", decimals: 18, priority: 7 },
  { network: "bsc", address: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", symbol: "BTCB", name: "Bitcoin BEP-20", decimals: 18, priority: 4 },
  { network: "bsc", address: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8", symbol: "ETH", name: "Ethereum BEP-20", decimals: 18, priority: 5 },
  { network: "bsc", address: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", symbol: "CAKE", name: "PancakeSwap", decimals: 18, priority: 3 },
  { network: "bsc", address: "0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3", symbol: "DAI", name: "Dai Stablecoin (BEP-20)", decimals: 18, priority: 8 },
];

export interface KnownEntity {
  address: string;
  network: NetworkId | "all";
  label: string;
  type: "exchange" | "protocol" | "burn" | "bridge" | "precompile";
}

/**
 * Known exchange hot wallets, protocol contracts, bridges and burn addresses.
 * These are excluded from qualifying results when identifiable. The list is
 * intentionally conservative — unknown contracts are detected on-chain.
 */
export const KNOWN_ENTITIES: KnownEntity[] = [
  { address: "0x0000000000000000000000000000000000000000", network: "all", label: "Null / burn address", type: "burn" },
  { address: "0x000000000000000000000000000000000000dead", network: "all", label: "Dead address", type: "burn" },
  { address: "0x0000000000000000000000000000000000000001", network: "all", label: "EVM precompile 1", type: "precompile" },
  { address: "0x0000000000000000000000000000000000000002", network: "all", label: "EVM precompile 2", type: "precompile" },
  { address: "0x0000000000000000000000000000000000000003", network: "all", label: "EVM precompile 3", type: "precompile" },
  { address: "0x0000000000000000000000000000000000000004", network: "all", label: "EVM precompile 4", type: "precompile" },
  { address: "0x28c6c06298d514db089934071355e5743bf21d60", network: "all", label: "Binance hot wallet", type: "exchange" },
  { address: "0x21a31ee1afc51d94c2efccaa2092ad1028285549", network: "all", label: "Binance hot wallet", type: "exchange" },
  { address: "0x564286362092d8e76ca61f68b56693fa6868a63e", network: "all", label: "Binance hot wallet", type: "exchange" },
  { address: "0xdfd5293d8e347dfe59e90efd55b2956a1343963d", network: "all", label: "Binance hot wallet", type: "exchange" },
  { address: "0x742d35cc6634c0532925a3b844bc454e4438f44e", network: "all", label: "Bitfinex cold wallet", type: "exchange" },
  { address: "0x3f5ce5fbfe3e9af3971dd833d26ba9b5c936f0be", network: "all", label: "Bitfinex cold wallet", type: "exchange" },
  { address: "0x0d0707963952f2fba59dd06f2b425ace40b492fe", network: "all", label: "Kraken hot wallet", type: "exchange" },
  { address: "0x5754284f345afc66a98fbb0a0afe71e0f007b949", network: "ethereum", label: "Tether Treasury", type: "protocol" },
  { address: "0xc6cde7c39eb2f0f0095f41570af89efc2c1ea828", network: "ethereum", label: "Tether Treasury", type: "protocol" },
  { address: "0x7a250d5630b4cf539739df2c5dacb4c659f2488d", network: "ethereum", label: "Uniswap V2 Router", type: "protocol" },
  { address: "0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45", network: "ethereum", label: "Uniswap V3 Router", type: "protocol" },
  { address: "0x8ad599c3a0ff1de082011efddc58f1908eb6e6d8", network: "ethereum", label: "Uniswap V3 USDC/ETH Pool", type: "protocol" },
  { address: "0xd9e1ce17f2641f24a83637ab66a2cca9c378b9f", network: "ethereum", label: "SushiSwap Router", type: "protocol" },
  { address: "0x1111111254fb6c44bac0bed2854e76f90643097d", network: "ethereum", label: "1inch Router", type: "protocol" },
  { address: "0x7d2768de32b0b80b7a3454c06bdac94a69ddc7a9", network: "ethereum", label: "Aave Pool", type: "protocol" },
  { address: "0x3d9819210a31b4961b30ef54beb2aed79b9cd3b", network: "ethereum", label: "Compound Comptroller", type: "protocol" },
  { address: "0xdef1c0ded9bec7f1a1670819833240f027b25eff", network: "ethereum", label: "0x Exchange Proxy", type: "protocol" },
  { address: "0x21a31ee1afc51d94c2efccaa2092ad1028285549", network: "bsc", label: "Binance hot wallet", type: "exchange" },
  { address: "0x28c6c06298d514db089934071355e5743bf21d60", network: "bsc", label: "Binance hot wallet", type: "exchange" },
  { address: "0x8894e0a0c962cb723c1976a4421c95949be2d4e3", network: "bsc", label: "Binance hot wallet", type: "exchange" },
  { address: "0x10ed43c718714eb63d5aa57b78b54704e256024e", network: "bsc", label: "PancakeSwap V2 Router", type: "protocol" },
];

const KNOWN_ENTITY_MAP = new Map<string, KnownEntity>();
for (const entity of KNOWN_ENTITIES) {
  KNOWN_ENTITY_MAP.set(`${entity.network}:${entity.address.toLowerCase()}`, entity);
  if (entity.network !== "all") {
    KNOWN_ENTITY_MAP.set(`all:${entity.address.toLowerCase()}`, entity);
  }
}

export function findKnownEntity(network: NetworkId, address: string): KnownEntity | undefined {
  const normalized = address.toLowerCase();
  return (
    KNOWN_ENTITY_MAP.get(`${network}:${normalized}`) ||
    KNOWN_ENTITY_MAP.get(`all:${normalized}`)
  );
}

const SPAM_NAME_PATTERNS = [
  /airdrop/i,
  /claim your/i,
  /you have won/i,
  /scam/i,
  /honeypot/i,
  /fake/i,
  /dust/i,
];

/** Conservative spam heuristic. Alchemy's isSpam flag is also honoured. */
export function isSpamToken(input: {
  symbol?: string | null;
  name?: string | null;
  address?: string | null;
  providerSpam?: boolean;
}): boolean {
  if (input.providerSpam) return true;
  const symbol = (input.symbol || "").trim().toUpperCase();
  const name = (input.name || "").trim();
  if (SPAM_NAME_PATTERNS.some((pattern) => pattern.test(name))) return true;
  if (symbol.length > 24) return true;
  if (name.length > 120) return true;
  return false;
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  tagline: string;
  description: string;
  docsUrl: string;
  keyEnv: string;
  discoverySupported: boolean;
  balanceSupported: boolean;
  pricingSupported: boolean;
  networks: NetworkId[];
  instructions: string[];
  status: "active" | "prepared" | "not-activated" | "requires-key";
  requiresApiKey: boolean;
  requiresRegistration: boolean;
  requiresPaymentMethod: boolean;
  attributionRequired: boolean;
  freeTier: string;
  category: "discovery" | "balance" | "pricing" | "multichain";
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "ethplorer",
    name: "Ethplorer",
    tagline: "Holder discovery + balances",
    description:
      "Primary discovery provider. getTopTokenHolders enumerates candidate wallets; getAddressInfo returns native + ERC-20/BEP-20 balances with USD prices; getTokenInfo resolves contract metadata.",
    docsUrl: "https://github.com/EverexIO/Ethplorer/wiki/ethplorer-api",
    keyEnv: "ETHPLORER_API_KEY",
    discoverySupported: true,
    balanceSupported: true,
    pricingSupported: true,
    networks: ["ethereum", "bsc"],
    requiresApiKey: true,
    requiresRegistration: true,
    requiresPaymentMethod: false,
    attributionRequired: true,
    freeTier: "Personal key: 10 req/s. Shared freekey: 2 req/s, 20/min, 100/hour, 1000/day.",
    category: "multichain",
    instructions: [
      "Create a free account at https://ethplorer.io and open the API Panel.",
      "Copy the personal API key into ETHPLORER_API_KEY (or paste it in the form below).",
      "Personal keys allow 10 requests/second. The shared public key 'freekey' is rate-limited to 2 requests/second and 100 requests/hour — development only.",
      "Ethplorer requires attribution: link to https://ethplorer.io or the API documentation.",
    ],
    status: "active",
  },
  {
    id: "alchemy",
    name: "Alchemy",
    tagline: "Multi-chain portfolio verification",
    description:
      "Portfolio API (assets/tokens/by-address) returns native + ERC-20 balances with metadata, prices and spam classifications in a single multi-chain request. Used as the primary balance verifier when configured.",
    docsUrl: "https://www.alchemy.com/docs/reference/portfolio-apis",
    keyEnv: "ALCHEMY_API_KEY",
    discoverySupported: false,
    balanceSupported: true,
    pricingSupported: false,
    networks: ["ethereum", "bsc", "polygon", "arbitrum", "base", "optimism", "avalanche"],
    requiresApiKey: true,
    requiresRegistration: true,
    requiresPaymentMethod: false,
    attributionRequired: false,
    freeTier: "Free plan: 12 req/s, 100k compute units/day. No credit card required.",
    category: "balance",
    instructions: [
      "Create a free account at https://dashboard.alchemy.com/signup.",
      "Create an app and copy the API key into ALCHEMY_API_KEY (or paste it below).",
      "The Portfolio API accepts up to 2 addresses and 5 networks per request; the scanner batches accordingly.",
      "Alchemy does not provide token-holder discovery — it is a balance verifier only.",
    ],
    status: "active",
  },
  {
    id: "helius",
    name: "Helius",
    tagline: "Solana balance verification (prepared)",
    description:
      "DAS searchAssets / getAssetList can verify Solana fungible balances. Helius cannot enumerate wealthy Solana wallets — a separate token-holder index is required before Solana discovery can be enabled.",
    docsUrl: "https://docs.helius.dev/blockchain-data/digital-asset-standard-das",
    keyEnv: "HELIUS_API_KEY",
    discoverySupported: false,
    balanceSupported: true,
    pricingSupported: false,
    networks: ["solana"],
    requiresApiKey: true,
    requiresRegistration: true,
    requiresPaymentMethod: false,
    attributionRequired: false,
    freeTier: "Free plan: 10 req/s, 1M credits/month. No credit card required.",
    category: "balance",
    instructions: [
      "Create a free account at https://dashboard.helius.dev and copy your API key.",
      "Set HELIUS_API_KEY (or paste it below) to enable Solana balance verification.",
      "Solana discovery remains disabled until a token-holder indexing source is configured.",
    ],
    status: "prepared",
  },
  {
    id: "goldrush",
    name: "Goldrush",
    tagline: "Optional multichain verification (not activated)",
    description:
      "Reserved adapter slot for optional multichain balance verification. Not activated in this build: no discovery endpoints are exposed and no requests are made unless explicitly enabled by an operator.",
    docsUrl: "https://docs.goldrush.dev/",
    keyEnv: "GOLDRUSH_API_KEY",
    discoverySupported: false,
    balanceSupported: false,
    pricingSupported: false,
    networks: [],
    requiresApiKey: true,
    requiresRegistration: true,
    requiresPaymentMethod: true,
    attributionRequired: false,
    freeTier: "Reserved slot. No free tier verified; not activated.",
    category: "multichain",
    instructions: [
      "GOLDRUSH_API_KEY can be stored for future use, but the adapter is not activated.",
      "No discovery or balance requests are sent to Goldrush in this build.",
    ],
    status: "not-activated",
  },
  {
    id: "routescan",
    name: "Routescan",
    tagline: "Keyless Ethereum discovery + balances",
    description:
      "Keyless free tier (2 req/s, 10,000 calls/day, no account). Provides token holder lists (tokenholderlist), ERC-20 holdings with USD prices, native balancemulti and ERC-20 transfer history. Transfer-derived candidates are labelled and are never a complete rich list.",
    docsUrl: "https://docs.routescan.io/",
    keyEnv: "ROUTESCAN_API_KEY",
    discoverySupported: true,
    balanceSupported: true,
    pricingSupported: false,
    networks: ["ethereum"],
    requiresApiKey: false,
    requiresRegistration: false,
    requiresPaymentMethod: false,
    attributionRequired: true,
    freeTier: "Keyless: 2 req/s, 10,000 calls/day. Free registered key: 5 req/s, 100,000 calls/day.",
    category: "multichain",
    status: "active",
    instructions: [
      "No account or API key is required for the keyless free tier.",
      "Optionally register a free API key to raise limits to 5 req/s and 100,000 calls/day.",
      "Attribution required: include a 'Powered by Routescan.io APIs' mention or backlink.",
      "BNB Chain is unsupported by Routescan (HTTP 200: chain not supported). Ethereum only.",
    ],
  },
  {
    id: "blockscout",
    name: "Blockscout",
    tagline: "Holder discovery + balance verification (free key)",
    description:
      "Open-source multichain explorer. Token holder lists, address token-balances and native balances. Keyless access to api.blockscout.com returns HTTP 402 (API key or X402 payment required) and public instances are Cloudflare-protected, so discovery stays disabled until a free API key is configured.",
    docsUrl: "https://docs.blockscout.com/",
    keyEnv: "BLOCKSCOUT_API_KEY",
    discoverySupported: true,
    balanceSupported: true,
    pricingSupported: false,
    networks: ["ethereum", "bsc"],
    requiresApiKey: true,
    requiresRegistration: true,
    requiresPaymentMethod: false,
    attributionRequired: false,
    freeTier: "Free API key plan. Keyless access blocked (HTTP 402). No credit card required.",
    category: "multichain",
    status: "requires-key",
    instructions: [
      "Create a free account at https://dev.blockscout.com (no credit card).",
      "Generate a free API key and set BLOCKSCOUT_API_KEY.",
      "Keyless access is blocked with HTTP 402; the adapter will not activate without a key.",
      "Chain and endpoint availability is checked dynamically before discovery is enabled.",
    ],
  },
  {
    id: "etherscan",
    name: "Etherscan",
    tagline: "Optional balance verification (free key)",
    description:
      "Optional Etherscan V2 multichain API. Free API keys require an account but no credit card. Kept optional: the scanner never requires Etherscan and never upgrades to a paid plan. Only used when a free key is explicitly configured.",
    docsUrl: "https://docs.etherscan.io/",
    keyEnv: "ETHERSCAN_API_KEY",
    discoverySupported: false,
    balanceSupported: true,
    pricingSupported: false,
    networks: ["ethereum"],
    requiresApiKey: true,
    requiresRegistration: true,
    requiresPaymentMethod: false,
    attributionRequired: true,
    freeTier: "Free API key: 3 req/s, 100,000 calls/day (conservative cap). BNB Chain is paid-only and disabled.",
    category: "balance",
    status: "requires-key",
    instructions: [
      "Create a free account at https://etherscan.io/register (no credit card).",
      "Set ETHERSCAN_API_KEY to enable optional balance verification.",
      "Etherscan is never required; Ethplorer and Routescan remain the primary providers.",
    ],
  },
  {
    id: "dia",
    name: "DIA",
    tagline: "No-key token pricing (primary)",
    description:
      "Primary candidate pricing source. GET /v1/assetQuotation/{blockchain}/{address} requires no API key, no registration and no credit card. Returns price, source timestamp and a signature. Stale, missing or invalid prices are rejected. DIA documents a hosted-API deprecation; health is checked on every request.",
    docsUrl: "https://www.diadata.org/docs/reference/apis/token-prices",
    keyEnv: "DIA_API_KEY",
    discoverySupported: false,
    balanceSupported: false,
    pricingSupported: true,
    networks: ["ethereum", "bsc"],
    requiresApiKey: false,
    requiresRegistration: false,
    requiresPaymentMethod: false,
    attributionRequired: true,
    freeTier: "No key, no registration. Rate limits apply. Hosted v1 API documented as deprecated.",
    category: "pricing",
    status: "active",
    instructions: [
      "No API key required. DIA is used as the primary pricing source.",
      "Prices are cached and rejected when stale, missing or invalid.",
      "DIA documents a hosted REST API deprecation; the adapter health check reports availability.",
    ],
  },
  {
    id: "coingecko",
    name: "CoinGecko",
    tagline: "Optional Demo pricing cross-check",
    description:
      "Optional independent price cross-check. Keyless public endpoints work but are heavily throttled (~10-30 req/min shared per IP). A free Demo key (account, no credit card) raises this to 100 req/min and 10,000 credits/month. Attribution required; no commercial redistribution rights are assumed.",
    docsUrl: "https://www.coingecko.com/en/api",
    keyEnv: "COINGECKO_DEMO_API_KEY",
    discoverySupported: false,
    balanceSupported: false,
    pricingSupported: true,
    networks: ["ethereum", "bsc"],
    requiresApiKey: false,
    requiresRegistration: false,
    requiresPaymentMethod: false,
    attributionRequired: true,
    freeTier: "Keyless: ~10-30 req/min shared. Demo key: 100 req/min, 10,000 credits/month.",
    category: "pricing",
    status: "active",
    instructions: [
      "Keyless public endpoints work but are throttled; results are cached aggressively.",
      "Optionally create a free Demo key at https://www.coingecko.com/en/api (no credit card).",
      "Used only as an independent cross-check against DIA prices.",
      "Attribution required. No commercial redistribution rights are assumed.",
    ],
  },
];



export const PROVIDER_MAP: Record<ProviderId, ProviderInfo> = Object.fromEntries(
  PROVIDERS.map((provider) => [provider.id, provider]),
) as Record<ProviderId, ProviderInfo>;

export interface ScanConfig {
  minValue: number;
  maxValue: number;
  maxResults: number;
  networks: NetworkId[];
  tokensPerNetwork: number;
  holdersPerToken: number;
  maxCandidates: number;
  balanceProvider: string;
  excludeContracts: boolean;
  excludeKnownEntities: boolean;
  excludeSpam: boolean;
  concurrency: number;
}

export const DEFAULT_SCAN_CONFIG: ScanConfig = {
  minValue: 100_000,
  maxValue: 500_000,
  maxResults: 10,
  networks: ["ethereum", "bsc"],
  tokensPerNetwork: 5,
  holdersPerToken: 100,
  maxCandidates: 0,
  balanceProvider: "auto",
  excludeContracts: true,
  excludeKnownEntities: true,
  excludeSpam: true,
  concurrency: 3,
};

export interface AppSettings {
  dailyBudget: number;
  concurrency: number;
  maxCandidates: number;
  holdersPerToken: number;
  tokensPerNetwork: number;
  balanceProvider: string;
  excludeContracts: boolean;
  excludeKnownEntities: boolean;
  excludeSpam: boolean;
  publicScans: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  publicScans: true,
  dailyBudget: 12000,
  concurrency: 3,
  maxCandidates: 0,
  holdersPerToken: 100,
  tokensPerNetwork: 5,
  balanceProvider: "auto",
  excludeContracts: true,
  excludeKnownEntities: true,
  excludeSpam: true,
};

export const RESULT_OPTIONS = [10, 25, 50] as const;

export function getNetwork(id: string): NetworkConfig | undefined {
  return NETWORK_MAP[id as NetworkId];
}

export function isEvmAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

export function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

export function explorerAddressUrl(network: NetworkId, address: string): string {
  return NETWORK_MAP[network].explorerAddress.replace("{address}", address);
}

export function explorerTxUrl(network: NetworkId, tx: string): string {
  return NETWORK_MAP[network].explorerTx.replace("{tx}", tx);
}

export function shortAddress(address: string, head = 6, tail = 4): string {
  if (address.length <= head + tail + 2) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
