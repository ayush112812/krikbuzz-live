# Local verification

Use Node.js 24 and run `npm.cmd ci` from the repository root. These PowerShell commands exercise the foundation.

```powershell
npm.cmd run lint
npm.cmd run format:check
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
docker compose --profile test config --quiet
docker compose --profile test up -d --wait postgres-test redis-test
npm.cmd run test:integration
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd run test:e2e
```

The browser check starts its own API and Vite on loopback ports 4311 and 4312. Keep the test services running. The API verifies the test database before migrating. The example uses installed Edge. For bundled Chromium, leave `PLAYWRIGHT_CHANNEL` unset and run `npx playwright install chromium` first. CI uses Chromium on Ubuntu.

Run `npm.cmd run test:unit` or `npm.cmd run test:contract` for focused checks. The integration suite uses its own PostgreSQL and Redis fixtures and never resets a database. To check development storage, follow the [startup instructions](README.md) and run these in a second terminal.

```powershell
(Invoke-WebRequest http://127.0.0.1:3000/api/health).Content
(Invoke-WebRequest http://127.0.0.1:5173/api/ready).Content
```

## Evidence

23 December 2026 IST, Windows, Node 24.24.0, npm 11.6.2, Docker Engine 28.5.1, Compose 2.40.3. Local checks covered 11 configuration cases, 3 HTTP and lifecycle tests, 2 real storage tests and 2 mobile-width Edge tests. The API returned exactly `{"status":"ok"}`. The browser recovered from a simulated 503 through a real proxied retry and rejected malformed success data.

A Windows port reservation blocked the first test database binding. The replacement ports passed Compose health checks. The first migration lost the password when the driver parsed a URL. Explicit pool fields fixed it. Pinning one Vite version resolved conflicting plugin types.

At 01:50 IST, a fresh export of the 40 indexed files passed `npm.cmd ci --offline` from a populated npm cache, migration, build and Compose validation. With no environment file, the compiled server and the development proxy both returned HTTP 200 for health and readiness against running local containers. The compiled server closed its listener after its SIGTERM handler ran.

The storage suite verifies the isolated database identity, repeated migrations, concurrent seeds, persistence across connections, rollback, retained history across two games and constraint failures. On 23 December 2026, five storage tests passed locally. Running `db:seed` twice created the demo once and preserved it on the second call. Drizzle detected no further schema changes. A separate empty PostgreSQL 17.9 instance went from zero to seven public tables after two migration runs. Exactly one concurrent seed created the demo and reopening the pool preserved it.

The authentication suite uses loopback HTTP, random credentials and the isolated database. It races two signups, checks token and role failures on test-only routes, verifies immediate demotion, tests throttling and captures logs for redaction checks. All 12 integration tests passed locally with PostgreSQL and Redis.

Four browser tests passed in Edge at 360 × 740. They cover keyboard signup, one request during repeated submission, failed and successful login, logout, expiry with the browser clock advanced, guest access, connection errors and the health proxy.

The 72 scoring and prediction cases passed locally on 23 December 2026. The eight-delivery example produced 11/0 in 1.0 overs at 11.00 runs per over. A. Rao scored 4 off 4 and faced next, P. Das scored 5 off 3 and extras added 2. The tests also cover free hits, run-outs at both ends, a maiden with byes, final-ball wickets, tied scores, winning penalties and all nine bucket pairs.

Deployed performance and match replay remain unverified.
