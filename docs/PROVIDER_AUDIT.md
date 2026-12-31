# Provider audit (live checks)

Checked during this release on 2026-12-30 UTC:

- DIA `assetQuotation/Ethereum/0x000...000`: HTTP 200, fresh ETH quote.
- DIA `assetQuotation/BinanceSmartChain/0x000...000`: HTTP 200, fresh BNB quote.
- DIA Ethereum USDT: HTTP 200, fresh quote.
- DIA BNB Chain USDT: HTTP 200 but timestamp 2026-12-03; rejected as stale.
- Routescan Ethereum `tokenholderlist`: HTTP 200, real holder records.
- Routescan BNB chain 56: HTTP 200 with `status: "0", message: "chain not supported"`; disabled.
- CoinGecko Ethereum native and BNB Chain USDT: HTTP 200, timestamped quotes.
- Ethplorer `getTopTokenHolders` (freekey): HTTP 200, real holder records.

DIA's official docs announce hosted REST API deprecation (20 December 2026). The endpoint still answered during this audit, but availability is not guaranteed. No paid provider or fallback is used.

Optional providers:
- Etherscan BNB Chain is paid-only; the adapter is Ethereum-only.
- Alchemy/Blockscout/Helius are optional and not activated without keys; no paid fallback is used.
- Goldrush is reserved and disabled.
