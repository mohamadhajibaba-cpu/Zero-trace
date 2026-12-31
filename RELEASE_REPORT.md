# Rich Wallet Scanner — release verification report

## Latest changes (2026-12-30): NOT verified by build or tests
No package registry or PostgreSQL was available. Only a TypeScript syntax parse of the two edited files was run.
- New English home page (`ProHome.tsx`); not rendered or tested. Older browser tests may need updating for it.
- Quota-paused scans now wait for `resume_at` instead of being reclaimed immediately.
- Resume enforces the three-active-scan limit.
- A late defer can no longer modify a candidate that was already released.
- `deploy/cron.example` defines CRON_SECRET for cron.

Before release run: `npm install && npm run typecheck && npm run lint && npm run build`, migrations and tests.

## Earlier validation (previous version, not re-run)
- `npx next typegen`: passed.
- `npm exec tsc -- --noEmit --pretty false`: passed.
- `npx eslint .`: passed.
- `npm run build`: passed.
- Fresh PostgreSQL migration: passed (21 tables created; valuation default = 4).
- Existing PostgreSQL migration: passed; history and wallet data preserved.
- Engine tests: 31 passed, 0 failed (including live DIA/Routescan checks, quota, deduplication, lease recovery and fresh-only valuation).
- Security tests: 10 passed, 0 failed, 1 conditional skip (the no-password case is skipped because ADMIN_PASSWORD is configured).
- Release invariant tests: 5 passed, 0 failed.
- Browser UI tests: 5 passed, 0 failed (initial empty state, history, explicit scan creation/cancellation, responsive public/admin pages).
- Runtime dependency audit: 0 vulnerabilities. Full audit reports 4 moderate development-only vulnerabilities in drizzle-kit/esbuild dependencies.

## Changed source groups
- `src/lib/engine/*`: durable queue, leases, heartbeats, owner fencing, checkpoints, recovery and completion rules.
- `src/lib/providers/*`: Ethplorer quota JSON handling, Routescan Ethereum-only guards, DIA/CoinGecko validation and caching.
- `src/lib/pricing/*`: PostgreSQL price locks, negative cache, freshness and volume checks.
- `src/app/api/scans/*`: read-only GETs; explicit POST actions only; legacy/current result separation.
- `src/app/api/worker/tick/*`: authenticated, bounded scheduler endpoint.
- `src/lib/auth.ts`, `src/lib/crypto.ts`, admin routes: server-side auth, CSRF, encrypted credentials.
- `src/components/*`: empty scanner state, historical metadata, current/legacy badges, responsive layout.
- `src/db/schema.ts`, `migrations/*`, `scripts/migrate.ts`: additive migrations and snapshot preservation.
- `tests/*`: release, engine, security and browser tests.

## Provider audit (live)
- Ethplorer freekey holder endpoint: HTTP 200; real holder records.
- Routescan Ethereum holder endpoint: HTTP 200; BNB chain 56 returns `chain not supported` and is disabled.
- DIA Ethereum/BNB native and Ethereum USDT: HTTP 200, fresh quotes. BNB USDT returned a stale 2026-12-03 quote and is rejected.
- CoinGecko Ethereum native and BNB USDT: HTTP 200 with timestamps; keyless quota is conservatively capped at 8/min.
- Optional Alchemy/Blockscout/Etherscan/Helius are not activated without keys. Goldrush is disabled.

## Known limitations
- Shared Ethplorer freekey is 100/hour; BNB scans pause and resume when quota opens. A free personal key is recommended.
- DIA documents hosted REST API deprecation; availability is not guaranteed.
- Serverless scheduling is supported by the authenticated endpoint but was not deployed to a serverless host in this environment.
- Legacy valuations are retained as historical estimates and excluded from current verified rankings. Re-verify a completed scan explicitly to refresh them.
- Scan #12 remains cancelled in the preserved database; its queued candidates are retained and can be resumed by the owner/admin.
