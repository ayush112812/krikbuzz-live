# Local verification

Use Node.js 24 and run `npm.cmd ci` from the repository root. Run the following in PowerShell.

```powershell
npm.cmd run lint
npm.cmd run format:check
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:cricket
npm.cmd run build
docker compose --profile test config --quiet
docker compose --profile test up -d --wait postgres-test redis-test
npm.cmd run test:integration
npm.cmd run test:persistence
npm.cmd run test:timing
npm.cmd run test:live
npm.cmd run test:ws50
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd run test:e2e
```

The browser check starts its own API and Vite on loopback ports 4311 and 4312. Keep the test services running. Each browser test owns a fresh schema in the verified test database. The fixtures use the real delivery writer with controlled deadlines. Run the suites in sequence to avoid competing with the timed checks. The example uses installed Edge. For bundled Chromium, leave `PLAYWRIGHT_CHANNEL` unset and run `npx playwright install chromium` first. CI uses Chromium on Ubuntu.

Run `npm.cmd run test:unit` or `npm.cmd run test:contract` for focused checks. The integration suite uses its own PostgreSQL and Redis fixtures and never resets a database. To check development storage, follow the [startup instructions](README.md) and run these in a second terminal.

```powershell
(Invoke-WebRequest http://127.0.0.1:3000/api/health).Content
(Invoke-WebRequest http://127.0.0.1:5173/api/ready).Content
```

## Evidence

23 December 2026 IST, Windows, Node 24.24.0, npm 11.6.2, Docker Engine 28.5.1, Compose 2.40.3. Local checks covered 11 configuration cases, 3 HTTP and lifecycle tests, 2 real storage tests and 2 mobile-width Edge tests. The API returned exactly `{"status":"ok"}`. The browser recovered from a simulated 503 through a real proxied retry and rejected malformed success data.

A Windows port reservation blocked the first test database binding. The replacement ports passed Compose health checks. The first migration lost the password when the driver parsed a URL. Explicit pool fields fixed it. Pinning one Vite version resolved conflicting plugin types.

At 01:50 IST, a fresh export of the 40 indexed files passed `npm.cmd ci --offline` from a populated npm cache, migration, build and Compose validation. With no environment file, the compiled server and the development proxy both returned HTTP 200 for health and readiness against running local containers. The compiled server closed its listener after its SIGTERM handler ran.

The storage suite verifies the isolated database identity, repeated migrations, concurrent seeds, persistence across connections, rollback, retained history and constraint failures. Running `db:seed` twice created the demo once and preserved it on the second call. A separate empty PostgreSQL 17.9 instance went from zero to seven public tables after two migration runs. Drizzle detected no outstanding schema changes after adding the archived scorecard.

The authentication suite uses loopback HTTP, random credentials and the isolated database. It races two signups, checks token and role failures, verifies immediate demotion, tests throttling and captures logs for redaction checks.

Browser tests at 360 × 740 cover keyboard signup, repeated submission, failed and successful login, logout, expiry, guest access, connection errors and the health proxy. Hosted Chromium at `54e5b12` caught a focus race that the first Edge run missed. With the browser clock paused, Tab focused the email field, then advancing 32 ms let a queued animation frame steal focus. The account view now focuses the heading during layout. The regression test checks heading focus and verifies that the email field keeps focus across the delayed frame.

The 72 scoring and prediction cases at `435cb0e` passed locally on 23 December 2026. The eight-delivery example produced 11/0 in 1.0 overs at 11.00 runs per over. A. Rao scored 4 off 4 and faced next, P. Das scored 5 off 3 and extras added 2. The tests also cover free hits, run-outs at both ends, a maiden with byes, final-ball wickets, tied scores, winning penalties and all nine bucket pairs.

The unit suite includes four generator checks. The separate `test:cricket` batch runs seeds 1–1,000 and compares each delivery with a second run restored from JSON after attempt 13 and at the innings change. It reconciles both scorecards against delivery facts and checks legal balls, strike, active players, free hits, bowling limits, chase closure and results.

On 23 December 2026 at 12:17 IST on the Windows setup above, 1,000 games and 240,136 deliveries passed with zero invariant failures in 5.196 seconds including replays. There were 432 wins by runs, 552 by wickets and 16 ties. The mean first innings was 169.93 runs. These figures describe this seed range. The tests set no thresholds for the distribution.

## Simulator checks

The transaction cases in `npm.cmd run test:integration` use separate writer and observer pools. Previously a delayed BEGIN leaked a checked-out client, and a blocked game read followed by a rollback timeout left a pooled session holding the match lock. The regression checks delay initialization, block a game read after the match lock, exceed a statement deadline and interrupt rollback six times. They check backend disappearance through `pg_stat_activity`, immediate lock acquisition, all five pool slots and shutdown within two seconds. A lost reply after a real commit leaves sequence 1 intact. The next automatic attempt at that deadline waits and the following deadline produces 2. A separate forced lock timeout exercises the running simulator's retry path.

Each writer fixture creates its own schema inside the verified test database and removes only that schema on close. Three simultaneous workers targeting one deadline committed one ball. Injected constraints rejected a ball after counter allocation and a summary after the innings-ending ball. Both transactions rolled back and retries kept the sequence contiguous. A fresh connection resumed a free hit after reseeding without changing the outcome. A clean export of the writer at `539ae9b` passed an offline install, lint, formatting, type checking, 97 unit and contract tests, the production build and 19 integration tests.

On 23 December 2026 at 12:36 IST, `test:timing` ran the regular 2,500 ms loop on local PostgreSQL. It sampled a monotonic clock after each commit and checked the stored sequence. The 31 deliveries yielded 30 intervals with a minimum of 2,401.8 ms, median of 2,496.2 ms, nearest-rank p95 of 2,525.8 ms and maximum of 2,608.2 ms. None exceeded 3,000 ms. Suspension and outages can interrupt the cadence. This test measures the writer cadence only.

## Persisted games and HTTP history

On the same setup at 12:39 IST, `test:persistence` used a controlled deadline and initial seed 1. Five games, 10 innings and sequences 1–1,218 matched uninterrupted scoring. Both archived cards, results, pending work and 10 unique innings completions reconciled. Writing and verification took 32.187 seconds excluding fixture setup and teardown.

A loopback client paused at the first batch while ball 1,218 committed. The pinned response ended at 1,217 and a fresh request returned all 1,218. Suffix checks covered a game change and 499, 500, 501 and 1,000 remaining balls. Aborting a blocked replay left no checked-out database connections. Eleven focused HTTP tests also passed, covering guest access, concurrent snapshots, cursor errors, incomplete history, commentary metadata, admin authorization and manual races. These are local correctness checks.

With the live transport enabled, 1,000 games again produced 240,136 deliveries and passed in 4.976 seconds. All five persisted games and 1,218 deliveries reconciled in 26.088 seconds, including the final score and next active players at each transition.

A timing check overlapping other local work recorded two intervals over three seconds, with a maximum of 3,489.18 ms. Database queries also timed out during overlapping test runs. These observations do not establish a specific cause. A failed account fixture query included driver bind parameters in the test diagnostic, so the fixture now reports a safe error. Running the same timing check alone on 23 December at 13:33 IST produced 30 intervals with min 2,428.73 ms, median 2,499.52 ms, p95 2,513.36 ms and max 2,580.73 ms. All 41 integration tests passed in the serial rerun. The cadence remains sensitive to host and database stalls.

## WebSocket recovery

`npm.cmd run test:integration` includes real guest sockets against Fastify and isolated PostgreSQL. Barriers pause registration and replay while another transaction commits. Tests cover the uncommitted window, consecutive wides, HTTP equality, duplicate hints, a lost tail, 500 → 502 with the first hint suppressed, a failed read, a missing row and repair, listener termination, game rollover and a 1,001-ball replay. A paused TCP reader with a corked server stream trips an 8 KiB test limit while a second socket continues. Further checks cover malformed upgrades, close codes, heartbeat, interrupted replay and shutdown.

On 23 December 2026 at 13:25 IST, all ten focused tests passed on the Windows setup above. The unchanged `scripts/check-live.mjs` received 2 and 3, disconnected for seven seconds, matched HTTP history through 5 and received 6 next on loopback.

## Local fan-out

Start the test containers above. Both `test:live` and `test:ws50` create an isolated schema and a separate loopback Fastify process. The former runs the original one-client reconnect script against the regular simulator. The latter seeds a real game up to sequence 217 using accelerated deadlines, waits for all 50 sockets to acknowledge that position, then uses the usual 2.5-second cadence. CI runs the shorter network and race cases. Run the full measurement separately.

The test writer wraps each regular writer transaction in an outer transaction. Its monotonic clock records the instant just before returning control to the driver for COMMIT, the observed acknowledgement and the start of each client message callback. PostgreSQL commits somewhere between those first two observations. The upper bound includes driver scheduling and the trip to the database before the commit. The lower bound subtracts the acknowledgement time and can be negative. The script reports both, preserves negatives and fails on an invalid upper bound or any upper bound at least 1,000 ms. It never uses the row timestamp. The API has its own process and clock. Only the writer and receiving clients need the common clock.

On 23 December 2026 at 13:27 IST on the Windows setup above with server `159b12c`, each client matched the final HTTP ledger for its window, including the last ball. The stable phase covered sequences 218–247. The table uses milliseconds, the midpoint median and nearest-rank percentiles.

| Live phase                             | Actual / expected |   Min | Median |   p95 |   p99 |   Max |
| -------------------------------------- | ----------------: | ----: | -----: | ----: | ----: | ----: |
| 50 clients, 30 balls, upper bound      |     1,500 / 1,500 | 12.08 |  21.70 | 40.28 | 46.45 | 48.06 |
| Same receipts, from acknowledgement    |     1,500 / 1,500 |  7.79 |  14.96 | 32.03 | 41.32 | 43.06 |
| 40 continuously connected, upper bound |         320 / 320 | 10.20 |  19.74 | 28.76 | 30.12 | 30.50 |
| 10 after reconnect, upper bound        |           20 / 20 | 25.05 |  26.70 | 28.62 | 28.76 | 28.76 |

Ten clients disconnected for 15.013 seconds and replayed all 60 missed receipts, covering sequences 248–253 and the game change at 250. All ten resumed live at 254. Connection start to replay completion took 59.12–101.13 ms, median 83.08 ms. The remaining 40 received all eight balls live. There were zero missing, duplicated, out-of-order or invalid receipts, unexpected disconnections, negative latencies or live receipts at or over one second. The COMMIT bracket was 4.20–12.41 ms and the longest interval between acknowledgements was 2,548.40 ms.

This measures a single local API on loopback. Internet latency, TLS, multiple instances and distributed publication still need separate verification.

## Live browser checks

At 13:36 IST on 23 December 2026, all 13 Edge tests passed on loopback, including the keyboard and account cases. The browser held the HTTP response at sequence 5 while 6 committed. A single socket resumed at 5 and received 6–12. Other cases dropped and duplicated frames, forced a future cursor, held stale data and took the browser offline at 247. The score stayed visible through the interruption and the feed resumed across game 2. Seeds 53 and 69 verified a successful chase and an all-out tie. The layout checks cover 320, 360, 390, 768 and 1,366 px, reduced motion, overflow, browser errors and reading older balls as new ones arrive.

React Strict Mode initially issued two snapshot requests. Deferring startup by a microtask lets cleanup cancel the first mount. Adding a match retry button made the diagnostics retry selector ambiguous. It now checks keyboard focus on the exact button inside the account dialog. The Vite proxy can log a connection reset when the fault tests interrupt sockets. Screenshots stay in the ignored local cache.
