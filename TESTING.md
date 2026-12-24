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
npm.cmd run test:mixed
npm.cmd run test:live
npm.cmd run test:ws50
npm.cmd run test:distributed
npm.cmd run test:predictions
npm.cmd run test:viewers
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd run test:e2e
```

The browser check starts its own API and Vite on loopback ports 4311 and 4312. Keep the test services running. Each browser test owns a fresh schema in the verified test database. The fixtures use the real delivery writer with controlled deadlines. Run the suites in sequence to avoid competing with the timed checks. The example uses installed Edge. For bundled Chromium, leave `PLAYWRIGHT_CHANNEL` unset and run `npx playwright install chromium` first. CI uses Chromium on Ubuntu.

Run `npm.cmd run test:unit` or `npm.cmd run test:contract` for focused checks. The integration suite uses isolated PostgreSQL schemas and Redis namespaces. The Redis restart test launches its own loopback container from the Compose test image with `--pull=never`, pauses commands and replaces that container on the same port. Keep Docker available to the test runner. It leaves Compose services and volumes alone. To check development storage, follow the [startup instructions](README.md) and run these in a second terminal.

```powershell
(Invoke-WebRequest http://127.0.0.1:3000/api/health).Content
(Invoke-WebRequest http://127.0.0.1:5173/api/ready).Content
```

## Evidence

The prediction checks on 24 December 2026 passed **235 distinct tests** locally on Windows with Node 24.24.0, npm 11.21.3 and Edge 159.0.4402.78. This includes 116 unit, 3 contract, 85 integration and 31 browser cases. The separate simulator and network measurements appear below.

### Earlier verification

On 24 December 2026 the Windows run passed **216 distinct tests** on Node 24.24.0 and npm 11.6.2 with Docker Engine 28.5.1. The count includes 116 unit, 3 contract, 71 integration and 26 Edge cases. The simulations, load measurements and repeat runs below are separate. A fresh offline install of the workspace manifests from the populated npm cache installed 357 packages. Lint, formatting, type checks, the production build and Compose validation passed.

The deterministic batch replayed 1,000 games with 240,136 deliveries in 2.211 seconds. Five persisted games covered all 1,218 consecutive sequences in 20.846 seconds. The original reconnect script observed 2 and 3, replayed through 5 and received 6 next. Its first simulator attempt started 3,471 ms after the fixture deadline during startup. No previous live commit existed for that interval.

23 December 2026 IST, Windows, Node 24.24.0, npm 11.6.2, Docker Engine 28.5.1, Compose 2.40.3. All 192 distinct tests passed locally, comprising 116 unit, 3 contract, 47 integration and 26 Edge tests. Separate simulations and receipt counts are excluded. The API returned exactly `{"status":"ok"}`. The browser recovered from a simulated 503 through a real proxied retry and rejected malformed success data.

A Windows port reservation blocked the first test database binding. The replacement ports passed Compose health checks. The first migration lost the password when the driver parsed a URL. Explicit pool fields fixed it. Pinning one Vite version resolved conflicting plugin types.

An earlier clean export passed `npm.cmd ci --offline` from a populated npm cache, migration, build and Compose validation. With no environment file, the compiled server and the development proxy both returned HTTP 200 for health and readiness against running local containers. The compiled server closed its listener after its SIGTERM handler ran.

The storage suite verifies the isolated database identity, repeated migrations, concurrent seeds, persistence across connections, rollback, retained history and constraint failures. Running `db:seed` twice created the demo once and preserved it on the second call. A separate empty PostgreSQL 17.9 instance went from zero to seven public tables after two migration runs. Drizzle detected no outstanding schema changes after adding the archived scorecard.

The authentication suite uses loopback HTTP, random credentials and the isolated database. It races two signups, checks token and role failures, verifies immediate demotion, tests throttling and captures logs for redaction checks.

Browser tests at 360 × 740 cover keyboard signup, repeated submission, failed and successful login, logout, expiry, guest access, connection errors and the health proxy. Hosted Chromium at `54e5b12` caught a focus race that the first Edge run missed. With the browser clock paused, Tab focused the email field, then advancing 32 ms let a queued animation frame steal focus. The account view now focuses the heading during layout. The regression test checks heading focus and verifies that the email field keeps focus across the delayed frame.

For login and signup, each test selected Show, dismissed the dialog and verified restored focus and an empty masked field on reopening. Both tests covered Escape, the close button and native close. A delayed signup response could not replace a newer session. The guest received the next ball on the original match socket. The subscription count excludes Vite’s development socket.

The 72 scoring and prediction cases at `435cb0e` passed locally on 23 December 2026. The eight-delivery example produced 11/0 in 1.0 overs at 11.00 runs per over. A. Rao scored 4 off 4 and faced next, P. Das scored 5 off 3 and extras added 2. The tests also cover free hits, run-outs at both ends, a maiden with byes, final-ball wickets, tied scores, winning penalties and all nine bucket pairs.

The unit suite includes four generator checks. The separate `test:cricket` batch runs seeds 1–1,000 and compares each delivery with a second run restored from JSON after attempt 13 and at the innings change. It reconciles both scorecards against delivery facts and checks legal balls, strike, active players, free hits, bowling limits, chase closure and results.

The batch completed 1,000 games and 240,136 deliveries in 2.089 seconds including replays, with zero invariant failures. There were 432 wins by runs, 552 by wickets and 16 ties. The mean first innings was 169.93 runs. These figures describe this seed range. The tests set no thresholds for the distribution.

## Simulator checks

The six lifecycle tests in `test:integration` use real PostgreSQL with separate writer and observer pools. Before the fix, a delayed BEGIN rejected after about 3.02 seconds and leaked the checked-out session. A blocked read after taking the match lock and a queued rollback both timed out in about 6.03 seconds total. The pool then counted the session as idle while PostgreSQL still held the lock.

With explicit ownership, the timed-out BEGIN session disappeared. PostgreSQL cancelled a blocked game read with `55P03` and a long statement with `57014`. The observer checked backend disappearance in `pg_stat_activity` and acquired the match row with `FOR UPDATE NOWAIT`. Six interrupted rollbacks left no ball, no waiting checkouts and all five pool slots usable together. The next commit produced 1. Writer pool shutdown took under two seconds in every case.

A lost acknowledgement after a real commit left sequence 1 intact. The same deadline produced no second ball and the next deadline produced 2. In a separate intentional interruption, the running simulator reported lock cancellation after 761 ms, retried and committed 1 and 2 within three seconds of each other. The interruption is excluded from the load measurements.

Each writer fixture creates its own schema inside the verified test database and removes only that schema on close. Three simultaneous workers targeting one deadline committed one ball. Injected constraints rejected a ball after counter allocation and a summary after the innings-ending ball. Both transactions rolled back and retries kept the sequence contiguous. A fresh connection resumed a free hit after reseeding without changing the outcome.

Both timing checks use the continuous 2,500 ms simulator on isolated PostgreSQL. They sample a monotonic clock after COMMIT acknowledgement and check the committed sequence. Timing values below use milliseconds, midpoint medians and nearest-rank percentiles.

| Run           | Commits | Intervals |      Min |   Median |      p95 |      Max | Over 3 s |
| ------------- | ------: | --------: | -------: | -------: | -------: | -------: | -------: |
| `test:timing` |      31 |        30 | 2,471.17 | 2,502.35 | 2,511.81 | 2,517.70 |        0 |
| `test:mixed`  |      31 |        30 | 2,484.66 | 2,498.67 | 2,515.89 | 2,517.22 |        0 |

The mixed run used a separate Fastify process, 50 steady sockets, three reconnecting sockets, 76 snapshot reads and 38 bounded history requests. After prefilling through 230, the simulator crossed the game boundary and reached 261. All 1,643 receipts matched, including 12 replays. There were zero missing, duplicate, inverted or invalid deliveries, unexpected closures, writer transaction failures or timeouts.

In that run, maximum time to acquire a writer connection was 17.47 ms. The locking read took at most 4.37 ms including the query round trip. The longest writer attempt took 35.24 ms. Maximum scheduling lateness was 17 ms and the writer process's event loop delay peaked at 25.08 ms with 10 ms sampling. These observations include no intentional database interruption.

## Persisted games and HTTP history

`test:persistence` used a controlled deadline and initial seed 1. Five games, 10 innings and sequences 1–1,218 matched uninterrupted scoring. Both archived cards, results, pending work and 10 unique innings completions reconciled. Writing and verification took 19.581 seconds excluding fixture setup and teardown.

A loopback client paused at the first batch while ball 1,218 committed. The pinned response ended at 1,217 and a fresh request returned all 1,218. Suffix checks covered a game change and 499, 500, 501 and 1,000 remaining balls. Aborting a blocked replay left no checked-out database connections. Eleven focused HTTP tests also passed, covering guest access, concurrent snapshots, cursor errors, incomplete history, commentary metadata, admin authorization and manual races. These are local correctness checks.

An earlier timing run overlapping other local work recorded two intervals over three seconds, with a maximum of 3,489.18 ms. Queries also timed out in overlapping suites. The cause of those intervals remains unconfirmed. Run the measurement commands sequentially. A failed account fixture query once included driver bind parameters in the diagnostic, so the fixture now reports a safe error.

## WebSocket recovery

`npm.cmd run test:integration` includes real guest sockets against Fastify and isolated PostgreSQL. Barriers pause registration and replay while another transaction commits. Tests cover the uncommitted window, consecutive wides, HTTP equality, duplicate hints, a lost tail, 500 → 502 with the first hint suppressed, a failed read, a missing row and repair, listener termination, game rollover and a 1,001-ball replay. A paused TCP reader with a corked server stream trips an 8 KiB test limit while a second socket continues. Further checks cover malformed upgrades, close codes, heartbeat, interrupted replay and shutdown.

The unchanged `scripts/check-live.mjs` received 2 and 3, disconnected for seven seconds, matched HTTP history through 5 and received 6 next on loopback. In this fixture the first attempt started after the API was ready. The simulator reported 2,864 ms of lateness for the first deadline. There was no previous commit to measure an interval against.

## Local fan-out

Start the test containers above. `test:live`, `test:mixed` and `test:ws50` create an isolated schema and a separate loopback Fastify process. `test:live` runs the original one-client reconnect script against the regular simulator. `test:ws50` seeds a real game up to sequence 217 using accelerated deadlines, waits for all 50 sockets to acknowledge that position, then uses the usual 2.5-second cadence. CI runs the shorter network and race cases. Run the full measurement separately.

Each client retains an arrival-ordered trace and every subscription cursor. Before evaluating latency windows, the check compares the entire trace to the contiguous range ending at the final HTTP ledger sequence. It checks replay boundaries, applied cursors, protocol errors and closes. A fixed 1.5-second drain bounds the wait for the last delivery. Payloads must match HTTP. The 22 unit cases include a cross-window 246 → 248 → 247 → 249 inversion, missing tails, duplicate receipts, premature live traffic and invalid timing brackets.

The test writer wraps each regular writer transaction in an outer transaction. Its monotonic clock records the instant just before returning control to the driver for COMMIT, the observed acknowledgement and the start of each client message callback. PostgreSQL commits somewhere between those first two observations. The upper bound includes driver scheduling and the trip to the database before the commit. The lower bound subtracts the acknowledgement time and can be negative. The script reports both, preserves negatives and fails on an invalid upper bound or any upper bound at least 1,000 ms. It never uses the row timestamp. The API has its own process and clock. Only the writer and receiving clients need the common clock.

All 50 complete sessions matched the ledger from 218 through 255, including the final delivery. The stable window covered 218–247. The table shows milliseconds. Each acknowledgement row uses the same receipts as the upper bound directly above it.

| Live phase                             | Actual / expected |  Min | Median |   p95 |   p99 |   Max |
| -------------------------------------- | ----------------: | ---: | -----: | ----: | ----: | ----: |
| 50 clients, 30 balls, upper bound      |     1,500 / 1,500 | 5.98 |  11.22 | 16.76 | 22.91 | 23.84 |
| From acknowledgement                   |     1,500 / 1,500 | 3.59 |   6.02 |  9.10 | 20.74 | 21.67 |
| 40 continuously connected, upper bound |         320 / 320 | 6.61 |  14.45 | 18.05 | 18.52 | 18.64 |
| From acknowledgement                   |         320 / 320 | 4.19 |   5.66 |  6.90 |  7.19 |  7.30 |
| 10 after reconnect, upper bound        |           20 / 20 | 8.92 |  12.68 | 16.56 | 16.59 | 16.59 |
| From acknowledgement                   |           20 / 20 | 6.72 |   7.05 |  7.20 |  7.24 |  7.24 |

Ten clients disconnected for 15.015 seconds and replayed all 60 missed receipts across sequences 248–253, including the game change at 250. All ten resumed live at 254. Connection start to replay completion took 23.29–39.51 ms, median 33.13 ms and p95 39.51 ms. The other 40 clients received all eight balls live.

Across 1,840 live receipts and 60 replays there were zero missing, duplicated, out-of-order or invalid receipts and no unexpected disconnections. Every live upper bound was below one second. Neither timing series had negative values. The COMMIT bracket was 2.01–12.34 ms and the longest interval between acknowledgements was 2,521.39 ms.

This table measures a single local API on loopback. Internet latency and TLS still need separate verification.

## Distributed integration

The prediction tests use isolated PostgreSQL schemas. They observe a blocked backend with `pg_blocking_pids` before letting the lock holder commit. A first pick wins against a waiting no-ball. Reversing the order closes the window while legal balls remain zero. A failed scoring constraint rolls back the closing ball and leaves the pick pending. Retrying on a new connection cannot award the points twice. Seeds 35, 92, 32 and 7 give 5, 6, 10 and 11 runs including extras and a scoring final delivery. Seed 53 ends both innings early and covers void picks.

`npm.cmd run test:integration` launches real Fastify children with separate ports, pools and subscriptions. In the Redis isolation case PostgreSQL hints are disabled and polling is set to 60 seconds. Both clients stay at zero until an independent publisher starts. Both then receive sequence 1, miss hint 2 and recover 2 before 3. A separate test restores normal polling, suppresses the last hint and fails the first history read. IPC controls these experiments without exposing a test route.

The migration test upgrades a schema with 130 unpublished balls while the next writer waits. Only 131 and 132 publish, with a worker restart between them. Process exits immediately before and after Redis leave all three test rows pending. Two replacement publishers recover in order. The second crash produces two hints for sequence 1 and one client delivery. Further tests interrupt a PostgreSQL read, reject a Redis script and hold the publisher while new deliveries commit.

The cache tests use 1,001 real deliveries. They compare HTTP and socket results against PostgreSQL, including corrupted score and game data, missing tails, separate key eviction, commentary changes and a stale retry. A short test window exercises concurrent signup and login attempts across both API ports. Direct clients cannot change their limit with forwarding headers.

### Index check

In a separate rollback-only fixture, 34,563 synthetic rows modeled a day of legacy history plus three eligible rows. A single large fixture insert exceeded the three-second driver deadline and continued running on the server. Cancelling just that insert let the waiting schema cleanup finish. Repeating with batches of 1,000 and a lateral row projection completed within the existing query deadlines. After `ANALYZE`, `EXPLAIN (ANALYZE, BUFFERS)` showed an index scan on `balls_unpublished` using both match ID and `seq > 34560`. It returned one row with three shared block hits in 0.067 ms. This is one local query plan, independent of the simulator runs.

### Local distributed measurements

The 24 December checks used server revision `eb77237` and the benchmark in this tree. `test:timing` measured 30 intervals from 31 commits. Minimum, median, p95 and maximum were 2,474.85, 2,499.91, 2,510.33 and 2,510.88 ms. In `test:mixed` the same statistics were 2,481.54, 2,497.78, 2,512.88 and 2,525.28 ms. Neither run crossed three seconds. Mixed traffic included 76 snapshots and 38 histories. All 1,643 receipts matched, including 12 replays.

`test:distributed` gives a fresh seed-1 game 217 accelerated deliveries and assigns that sequence as the fixture cutover. It starts two independent Fastify children and a publisher in a third child. The test driver runs the regular simulator and receives messages on one monotonic clock. It waits for 25 ready clients per port, then measures 50 consecutive live commits through 267 at the usual cadence. The first 30 use the same sequences as `test:ws50`. Both commands share the COMMIT bracket and full arrival-order validator described above. The distributed reference is a PostgreSQL read of the entire fixed range. Test startup and accelerated prefill are outside the 49 steady delivery intervals.

The first single-hub run matched all 1,900 expected receipts, with 60 replays and a maximum catch-up time of 38.07 ms. For the two-hub run, the driver confirmed distinct PIDs and ports and waited for both subscriptions. The first scheduled tick was 1,850 ms late relative to the prefill deadline while the workers started. Publication and dispatch then reached 267 on both hubs. Each hub observed 50 Redis hints. The 49 intervals measured 2,472.82 / 2,501.99 / 2,514.99 / 2,527.11 ms for minimum, median, p95 and maximum.

| First run, live upper bound in ms | Actual / expected |  Min | Median |   p95 |   p99 |   Max |
| --------------------------------- | ----------------: | ---: | -----: | ----: | ----: | ----: |
| Single API, 218–247               |     1,500 / 1,500 | 6.24 |   9.30 | 15.92 | 25.85 | 26.79 |
| Two APIs, 218–247                 |     1,500 / 1,500 | 6.89 |  11.06 | 19.51 | 35.26 | 36.30 |
| A, 218–267                        |     1,250 / 1,250 | 6.62 |  10.44 | 18.09 | 34.15 | 36.30 |
| B, 218–267                        |     1,250 / 1,250 | 6.80 |  10.48 | 17.95 | 33.84 | 36.09 |
| Both, 218–267                     |     2,500 / 2,500 | 6.62 |  10.46 | 18.00 | 33.93 | 36.30 |

| Repeat, live upper bound in ms | Actual / expected |  Min | Median |   p95 |   p99 |   Max |
| ------------------------------ | ----------------: | ---: | -----: | ----: | ----: | ----: |
| Single API, 218–247            |     1,500 / 1,500 | 6.30 |   9.30 | 16.17 | 24.63 | 25.50 |
| Two APIs, 218–247              |     1,500 / 1,500 | 7.01 |  10.73 | 26.07 | 31.48 | 35.11 |
| A, 218–267                     |     1,250 / 1,250 | 6.91 |   9.92 | 23.70 | 30.87 | 34.56 |
| B, 218–267                     |     1,250 / 1,250 | 7.11 |   9.96 | 21.45 | 31.26 | 35.11 |
| Both, 218–267                  |     2,500 / 2,500 | 6.91 |   9.95 | 22.33 | 30.97 | 35.11 |

The repeat also matched all 1,900 single-hub receipts. Its maximum reconnect time was 41.33 ms. Distributed startup was 1,027 ms late against the accelerated fixture deadline. The 49 measured intervals ranged from 2,471.10 to 2,524.81 ms, median 2,500.62 and p95 2,515.44. Both distributed trials finished with 50 complete sessions, 50 Redis hints per instance and zero missing, duplicate, inverted or invalid deliveries, unexpected closes, live receipts at or above one second, Redis errors, PostgreSQL timeouts, reconciliation recoveries or pending publications.

For the matched 30-ball windows, the two-process median was 1.76 and 1.43 ms higher, roughly 19% and 15%. The 1% performance objective remains unmet. On the repeat, the single API peaked on 218 with a 2.48 ms commit bracket. Both distributed hubs peaked on 228 with a 5.16 ms bracket and up to 29.95 ms after acknowledgement. The extra hub performs its own PostgreSQL verification and the publisher uses the same host. No missed Redis hint or reconciliation delivery was recorded. These observations cannot isolate database, scheduling and network costs. They measure loopback, without a proxy, TLS or public network.

### Concurrent predictions

On 24 December 2026, Windows, Node 24.24.0 and npm 11.21.3, the writer and hubs at `f0bb892` ran on loopback. The single API fixture lacks the distributed Redis transport and separate publisher. The earlier 1.43–1.76 ms difference therefore cannot isolate horizontal scaling. A controlled comparison with identical transport remains open.

`test:predictions` uses the distributed benchmark and its full delivery checks. Fifty pre-authenticated fans post once per available window across both ports. Half submit immediately and half after 2,450 ms to compete with the next tick. All submit immediately for the new game's first over. Both distributed runs used the same 50 deliveries, clients and 2.5-second cadence. Times are upper bounds in milliseconds.

| Workload                     | Receipts | Median |    p95 |    p99 |    Max | Longest commit interval |
| ---------------------------- | -------: | -----: | -----: | -----: | -----: | ----------------------: |
| Single API, 218–247          |    1,500 |   9.69 |  17.01 |  25.93 |  26.80 |                2,522.81 |
| Two APIs, 218–267            |    2,500 |  10.48 |  16.43 |  24.90 |  27.36 |                2,525.23 |
| Two APIs with picks, 218–267 |    2,500 |  11.30 | 119.93 | 165.91 | 181.01 |                2,525.85 |

The loaded run came first. Both runs had 50 complete sessions, no missed, duplicate, invalid or inverted deliveries and no timeouts. On 218–247 the distributed medians were 10.87 ms without picks and 11.54 ms with picks. For all 50 balls the median rose by 0.82 ms and p95 by 103.50 ms. The 1% goal remains unverified. These are single trials with driver instrumentation in the loaded run. The slowest receipt there was on 258, an ordinary delivery with a 5.71 ms commit bracket. Reconciliation recovered one delivery on A and two on B. Pool queues coincided with the workload, but the measurements cannot attribute individual delays.

All 450 submissions succeeded across nine windows. At the cutoff 350 picks had scored and 100 awaited play or settlement. Each hub made eight ranking reads and each fan received seven updates, including the reset. Median, p95 and maximum POST times were 113.83, 229.71 and 308.18 ms. Both five-connection pools had up to 21 waiters observed at checkout. Median locking reads took 32.70 and 32.83 ms, including the round trip. The slowest was 96.19 ms. Median submission transactions took 40.96 and 40.71 ms with five driver calls each, excluding the user lookup.

The writer used one connection with no observed queue. Its slowest locking read took 13.79 ms. The 42 ordinary transactions used 11 calls and took a median 23.62 ms. Eight closing transactions took a median 27.24 ms and used 13 calls, or 16 at rollover. Counts include transaction control, the fixture savepoint and a single call for local timeouts. Times cover BEGIN through acknowledged COMMIT. One closing over had no picks.

`test:timing` peaked at 2,518.02 ms across 30 intervals. `test:mixed` matched 1,643 receipts including 12 replays and peaked at 2,515.26 ms. At sequence 252 the database deadline was 4,500 ms late while the monotonic acknowledgement gap measured 2,503.60 ms. The discrepancy is unexplained. `test:ws50` matched all 1,900 receipts including 60 replays, with a maximum catch-up of 39.59 ms. The distributed recovery and Redis outage phases matched 2,164 and 30 receipts respectively.

### Comparing prediction traffic

Use `npm.cmd run test:distributed -- --stable` for just the distributed control and alternate it with `npm.cmd run test:predictions`. Both prepare 50 accounts and run the same probes after prefill and socket startup. The normal `test:distributed` command still includes recovery and Redis failure checks. Keep other tests idle during measurements.

Each run reports all 2,500 live receipts, including the first delivery. The per-sequence trace marks closing deliveries and ticks targeted by delayed submissions, including the corresponding ticks in the control. PostgreSQL and Redis hint arrival and the end of dispatch are relative to the pre-COMMIT sample on a host monotonic clock checked over IPC. The watermark and history timings split pool acquisition from driver round trips. Locking reads include execution and transport. Waiter counts are sampled at checkout. The event loop histogram samples at 10 ms. Startup lateness is separate from the 49 acknowledgement intervals.

`test:viewers` adds browser request patterns to the same nine windows. Fifty signed-in viewers open Predict, refresh their own results after settlement and wait for the new game's board before posting. Two extra guests reconnect on opposite hubs from 248 through 250 and check the reset. The driver validates private buckets, awards, guest responses, live deliveries and replay separately. These are HTTP and WebSocket clients. Playwright covers rendering and response races.

The integration suite separately stresses the cutoff with six continuous submission loops across two pools and seven normal simulator ticks. This deliberately includes duplicate attempts. In a local `FOR SHARE` experiment, two writer statements timed out and the longest acknowledgement interval reached 5,181.80 ms. With `FOR UPDATE`, the same test completed 1,311 attempts, accepted 78 picks and peaked at 2,526.67 ms with no writer failures. Other cases use PostgreSQL waiters to check distinct fans, duplicate rollback, both first-ball orderings and a stale game header queued during rollover.

### Controlled failures

The reconnect phase uses accelerated deadlines with the actual transactional writer. Five clients moved from A to B across innings and back across a game change. After shutting down A, ten clients reconnected to B. Five stayed on B throughout and two new clients joined the restarted A. All 2,164 expected receipts matched, including 135 replays. The maximum catch-up time was 29.89 ms and the maximum live upper bound was 21.53 ms. The test verifies the expected server shutdown code on each affected connection.

In the separate six-client Redis experiment, a silent server caused authentication to return 503 in 405.68 ms. With Redis stopped, three deliveries committed and HTTP history agreed with PostgreSQL. All 30 receipts matched and the maximum live upper bound was 21.25 ms. Both command and subscriber connections and the publisher were ready 616.58 ms after the replacement Redis answered a probe. From the start of container replacement, reconnection took 1,328.13 ms and the backlog reached zero at 1,483.68 ms. Later hints did not duplicate fan receipts.

The repeat also matched 2,164 receipts and 135 replays. Maximum catch-up was 25.59 ms. The separate outage matched 30 of 30, recovered connectivity 587.41 ms after the probe and drained the three pending rows 1,455.24 ms after restart began. Neither controlled phase had unexpected disconnections, duplicates, gaps, inversions or one-second live receipts.

Across the additional integration runs the highest catch-up time was 57.34 ms. One focused rerun reached 290.30 ms for a live receipt during accelerated failure testing, with all 2,164 receipts correct and no threshold breach. Its cause is unconfirmed. The ordinary 2.5-second benchmarks above exclude these fault runs.

## Live browser checks

The prediction cases exercise keyboard selection, a held submission and a second click, a real duplicate, a rejected session, offline settlement, over 20 and the next innings. A signed-in fan sees the result, earned points and rank. A guest receives the same standings from the socket without a second HTTP read after a successful refresh. The layout test saves ignored screenshots at 320, 360, 390, 768 and 1,366 px using real picks in an isolated game.

The first Edge run timed out waiting for the retry button. Strict Mode had started a second leaderboard request that bypassed the simulated 503. Deferring startup until after the first cleanup fixed it. All five prediction cases passed with an explicit check for exactly one request before retry.

The browser held the HTTP response at sequence 5 while 6 committed. A single socket resumed at 5 and received 6–12. Other cases dropped and duplicated frames, forced a future cursor, held stale data and took the browser offline at 247. The score stayed visible through the interruption and the feed resumed across game 2. Seeds 53 and 69 verified a successful chase and an all-out tie. The layout checks cover 320, 360, 390, 768 and 1,366 px, reduced motion, overflow, browser errors and reading older balls as new ones arrive.

A snapshot at 251 followed by legacy 252 and projected 253 reached live on one socket and applied 254. Further cases covered a single legacy ball, 32 legacy balls across innings, game rollover, a live ball overtaking HTTP, a snapshot ahead of a missing frame, failed refresh, disconnection and stale responses. Assertions compare the score, overs, active players and recent sequences with the API after recovery. A controlled clock verified the initial waiting state, ten-second stall detection across reconnects and return to play.

React Strict Mode initially issued two snapshot requests. Deferring startup by a microtask lets cleanup cancel the first mount. Adding a match retry button made the diagnostics retry selector ambiguous. It now checks keyboard focus on the exact button inside the account dialog. The Vite proxy can log a connection reset when the fault tests interrupt sockets. Screenshots stay in the ignored local cache.
