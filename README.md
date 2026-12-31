# Rich Wallet Scanner — Release Candidate

Public, read-only wallet discovery for Ethereum and BNB Chain. No wallet connection or user registration is required. Admin pages and APIs are protected by a server-side password.

## Quick start

1. `npm ci`
2. Copy `.env.example` to `.env` and set `DATABASE_URL`, `ADMIN_PASSWORD` (12+ characters), `CRON_SECRET` (16+ characters), and `APP_SECRET` (32+ random characters; required for production, legacy DATABASE_URL fallback remains for existing keys).
3. `npx tsx scripts/migrate.ts`
4. `npm run build`
5. `npm run start`

On an existing database, the migration runner skips the baseline and applies only additive release migrations. It never deletes scan history, candidates, balances or assets.

## Worker deployment

`WORKER_MODE=embedded` runs a durable worker in the Node process. `WORKER_MODE=scheduler` disables timers; call `POST /api/worker/tick` every minute with `Authorization: Bearer $CRON_SECRET`. The endpoint is hidden (404) without a valid secret. It is bounded to 45 seconds and uses PostgreSQL leases, heartbeats and `FOR UPDATE SKIP LOCKED`. GET requests never execute worker processing.

For a separate worker: `npx tsx --conditions=react-server scripts/worker.ts`. See `deploy/worker.service` and `deploy/cron.example`. Serverless hosting needs an external scheduler; it is not tested here.

## Free provider policy

- Ethereum: Routescan keyless holder indexing and balance API (2 req/s, 10,000/day). BNB Chain is explicitly unsupported by Routescan.
- BNB Chain: Ethplorer/Binplorer holder indexing and balances; personal free key recommended. Shared `freekey` is limited to 2/s, 20/min, 100/hour, 1000/day, 3000/week.
- DIA: keyless `assetQuotation/{blockchain}/{address}`; `Ethereum` and `BinanceSmartChain`. A 404 is cached as unlisted, never zero. Quotes older than 24h or with inadequate volume are rejected. DIA documents hosted API deprecation; availability is monitored, not guaranteed.
- CoinGecko: optional Demo key (100/min, 10k/month); keyless use is conservatively limited to 8/min. Attribution required; no commercial redistribution rights assumed.
- Alchemy, Etherscan, Helius, Blockscout and Goldrush are optional/reserved; no paid fallback or automatic upgrade is used.

## Valuation policy

Only timestamped, fresh, reliable quotes count toward verified USD. Routescan's undated prices are indicative only and excluded from verified totals. Missing prices are not zero. Legacy valuations are retained as historical snapshots and labelled unverified; they are not ranked as current results. Token quantities use raw integer balances and exact decimals (BigInt).

## Security

Admin APIs and pages require a server-side session. Passwords are environment-only; session tokens are random and stored as hashes. Cookies are HttpOnly, SameSite protected, Secure on HTTPS. Mutations require same-origin requests. Provider credentials are AES-256-GCM encrypted at rest. Set `APP_SECRET` before saving keys and keep it stable; changing it requires re-entering stored credentials.

## Tests

- `npx next typegen`
- `npm exec tsc -- --noEmit --pretty false`
- `npx eslint .`
- `npm run build`
- `npx tsx --conditions=react-server --test --test-concurrency=1 tests/engine.test.ts`
- With the server running: `npx tsx --conditions=react-server --test --test-concurrency=1 tests/security.test.ts`
- `npx playwright install chromium` then `npx tsx --conditions=react-server --test --test-concurrency=1 tests/ui.test.ts`

Tests use PostgreSQL and real provider endpoints where available. They create only test scans and clean up their own rows. Do not run destructive tests against production.

## Release archive

`public/downloads/rich-wallet-scanner.zip` contains source, migrations, tests and deployment examples. It excludes `.env`, node_modules, build output and screenshots.
