# Architecture

```text
React → Vite /api proxy → Fastify
                            ├─ POST /api/auth/signup and /api/auth/login → PostgreSQL
                            ├─ GET /api/health → process status
                            └─ GET /api/ready  → PostgreSQL + Redis
```

The client and API share a strict health response contract. The phone view reports the last check and lets the user retry. Vite serves the client on loopback and proxies relative API requests. No provider configuration enters the client.

Fastify owns the storage lifecycle. Health always returns HTTP 200 with `{"status":"ok"}` while the server is accepting requests. Readiness runs a PostgreSQL query and a Redis ping concurrently. Concurrent probes share the same work. A failure returns 503 and the next probe retries. Shutdown drains requests and releases both clients.

PostgreSQL is the durable store. Redis is replaceable. Compose binds development services to loopback on ports 15432 and 6379. The test profile uses separate containers, volumes and ports 15433 and 56379. Each database has its own non-superuser owner and password. The test verifies its identity before migrating.

## Match storage

Drizzle runs versioned SQL explicitly. Generate changes with `npm run db:generate` and review the SQL before migrating. A deferred foreign key in the migration lets the seed insert a match and its current game in one transaction. Only the transaction creating the match can seed the roster. Startup never replaces data.

`matches` owns the stable public ID, current scorecard, scheduling state and integer `latest_seq`. Each `games` row is keyed by match and game number. The future delivery writer must lock the match and increment its counter in the same transaction as the ball insert. A failed write then rolls back the counter. The primary key on `balls(match_id, seq)` orders replay across games without a separate sequence generator. Public counters use PostgreSQL integers that serialize as JSON numbers.

Each ball records physical runs independently of bat runs and extras. Game and over indexes support statistics pinned to a game and sequence. Partial indexes cover unpublished balls, pending commentary, processing leases, unsettled picks and scored picks. Delivery writing, replay and workers are pending.

`users` enforces normalized unique emails and fan/admin roles. Predictions reference a user and game and allow one bucket per user, game, innings and over. Chat references the same owners. Each innings summary references a game and the final delivery in its match.

## T20 scoring

`startGame` uses the seeded Coast and Hills XIs. Names identify players within these fixed rosters. Coast bats first. Five bowlers rotate in order, so each can bowl at most four overs and never two in a row. `playDelivery` checks the requested innings and validates one outcome. It returns a new game, the delivery with its original participants and post-ball score, and separate over and innings end flags. Its delivery number counts attempts within an innings, including extras. Only the future database writer assigns a public sequence.

Completed runs change ends on odd counts. A penalty or boundary allowance leaves the ends alone. The sixth legal ball switches ends after any replacement batter arrives. No-balls count as [balls faced](https://nswcusa.cricketnsw.com.au/app/uploads/2020/05/Scorers-Manual-130922-w-sheets.pdf#page=47), wides do not, and neither advances the over. Bowling figures count wide and no-ball deliveries while the extras breakdown counts runs. Byes and leg byes can leave a maiden intact. The scorecard derives overs, rates, batting status and the current partnership from integer counters and falls of wickets.

The simulation supports bowled, caught and lbw on ordinary legal balls. A run-out models a failed return to either original end before crossing, with no completed run or bowler credit. This is the only supported free-hit dismissal. Illegal balls carry a free hit forward. The demo excludes dismissals on illegal balls, mixed extras on a no-ball, overthrows and interruptions.

Ten wickets or 120 legal balls close an innings. The first card is retained while a fresh chase opens at one more than that total. Scoring stops at victory, including on a penalty alone. A winning boundary counts in full. See [ICC clauses 16.5 and 21.19 on winning runs and free hits](https://images.icc-cricket.com/image/upload/prd/rz8dfczzfiwa0pwzmcs3.pdf). Equal final scores stand as a tie. `nextGame` prepares a separate game only after a result.

`generateDelivery` takes the current innings and a separate Mulberry32 generator state. It draws twice per attempt, for the outcome and its details. Phase, wickets remaining, free hits and chase pressure affect the weights. These are simulation choices without player ratings or statistical calibration. A third consecutive illegal draw becomes a dot. To resume, save the returned 32-bit word and consecutive illegal count alongside the new game state in the same checkpoint. Reusing the original seed would restart the stream.

The shared `predictionWindow` returns just the upcoming over. The first attempt locks it even if illegal. No window exists during over 20 or after completion. A prepared innings opens over 1. The three buckets are 0–5, 6–10 and 11+ runs including extras, worth 10, 3 or 0 points by distance from the chosen bucket. Submission and settlement are pending.

## Authentication

Shared Zod contracts trim and lowercase email and strip unrecognized input. Signup explicitly selects the fan role. Argon2id uses a random salt and memory-hard hashing (19 MiB, two passes, one lane). Hashing happens before the insert. A unique email constraint and `ON CONFLICT DO NOTHING` resolve races without overwriting accounts. Unknown logins still verify a dummy hash. Each API process limits auth traffic by source IP to 20 attempts per minute. A trusted proxy and shared limiter will be needed before scaling out.

HS256 tokens contain a UUID subject, issuer, audience, issue time and 30-minute expiry. The Bearer guard validates these fields and the signature before reading the current role from PostgreSQL. Demotion takes effect on the next guarded request. The simulation route remains pending. Logs omit request bodies and authorization headers.

The browser keeps the token only in React memory and reads its expiry for UI timing. Reloading requires login again. This avoids persistent browser storage, but injected scripts could still access a live session. Logout discards the local token. A copied token remains valid until expiry unless its key changes or the user is removed.
