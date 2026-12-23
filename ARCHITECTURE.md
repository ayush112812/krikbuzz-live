# Architecture

```text
React → Vite /api and /ws → Fastify
                            ├─ POST /api/auth/signup and /api/auth/login → PostgreSQL
                            ├─ GET /api/matches and /api/matches/:id/balls → PostgreSQL
                            ├─ POST /api/matches/:id/simulate → admin guard → delivery writer
                            ├─ GET /api/health → process status
                            └─ GET /api/ready  → PostgreSQL + Redis
Simulator → delivery writer → PostgreSQL transaction
                               ├─ lock match, apply delivery, increment latest_seq
                               └─ commit ball, checkpoint, game changes and NOTIFY
                                                            ↓
PostgreSQL latest_seq ← 250 ms poll ──→ per-match dispatcher ← LISTEN
PostgreSQL balls ──→ verified ranges ──→ live fan-out + per-socket replay
                                                ↓
                                      /ws → browser cursor
```

The client and API share a strict health response contract. Vite serves the client on loopback and proxies relative API requests and WebSocket upgrades. No provider configuration enters the client.

Fastify owns the storage lifecycle. Health always returns HTTP 200 with `{"status":"ok"}` while the server is accepting requests. Readiness runs a PostgreSQL query and a Redis ping concurrently. Concurrent probes share the same work. A failure returns 503 and the next probe retries. Shutdown drains requests and releases both clients.

PostgreSQL is the durable store. Redis is replaceable. Compose binds development services to loopback on ports 15432 and 6379. The test profile uses separate containers, volumes and ports 15433 and 56379. Each database has its own non-superuser owner and password. The test verifies its identity before migrating.

## Match storage

Drizzle runs versioned SQL explicitly. Generate changes with `npm run db:generate` and review the SQL before migrating. A deferred foreign key in the migration lets the seed insert a match and its current game in one transaction. Only the transaction creating the match can seed the roster. Startup never replaces data.

`matches` owns the stable public ID, current scorecard, scheduling state and integer `latest_seq`. Each `games` row is keyed by match and game number. The primary key on `balls(match_id, seq)` orders replay across games. A PostgreSQL integer fits exactly in a JSON number.

Each ball records physical runs independently of bat runs and extras. Game and over indexes support statistics pinned to a game and sequence. Partial indexes cover unpublished balls, pending commentary, processing leases, unsettled picks and scored picks. Publication and commentary workers are pending.

`users` enforces normalized unique emails and fan/admin roles. Predictions reference a user and game and allow one bucket per user, game, innings and over. Chat references the same owners. Each innings summary references a game and the final delivery in its match.

## Delivery transactions and recovery

The application checks out one PostgreSQL client before Drizzle starts a transaction. Drizzle binds all queries to that client, including rollback. The application releases it once, discarding it on any failure, even a failed BEGIN or rollback. The original operation error takes precedence over a cleanup failure. Existing outer transactions use savepoints. Migrations have the same connection ownership without the match deadlines.

Pool acquisition is bounded at 2 seconds and driver reads at 3 seconds. Match transactions set local PostgreSQL limits of 750 ms per lock wait, 2 seconds per statement and 5 seconds idle in a transaction. This gives the server time to cancel a blocked query before the driver deadline. A driver timeout alone cannot confirm cancellation. These settings do not change the listener session.

After an unconfirmed COMMIT the simulator checks the persisted deadline under lock on a new connection. An administrator receives a service error on uncertainty. Check the match history before submitting again. A new manual request after the cooldown can produce another ball because there is no request idempotency key.

`advanceMatch` locks one match with `FOR UPDATE` and reads its current game and PostgreSQL clock after acquiring the lock. It validates the checkpoint, generates one outcome and applies the reducer. The match update increments `latest_seq` with `RETURNING`. The ball, new checkpoint, game totals, schedule and any end-of-innings records commit together. A failure rolls the counter back too. The transaction makes no external calls. Every committed ball starts unpublished with commentary pending.

The versioned checkpoint in `matches.scorecard` holds the active game and generator. The initial seed is chosen once on creation. Only the exact old unplayed seed at sequence zero uses the original game's creation time to initialize its first random stream. The writer checks the roster, card totals, active players, target, game range and generator draw count before continuing. Invalid state stops progression and raises a redacted diagnostic. Reseeding never repairs or replaces existing state.

The final delivery keeps its own game, innings, participants and score. Each completed innings adds a single pending summary with its final sequence. The nullable `games.scorecard` column preserves the completed cards after the match advances. A finished game also records its result and end sequence. The same transaction prepares the next game with an incremented seed and start sequence, leaving its first delivery for the next tick.

The dedicated simulator awaits each attempt before scheduling another. An automatic attempt must be due under the lock, so a competing process sees the new deadline. Up to 500 ms of lateness keeps the original 2,500 ms cadence. A longer interruption schedules from the resumed delivery without catch-up. Manual play requires at least one second since any ball and moves the deadline to 2,500 ms after the new ball. The loop subtracts elapsed work, retries failures with backoff from 250 to 2,500 ms and drains in-flight work on shutdown. The separate status check reads committed progress against the database clock. A missing delivery or a gap over three seconds flags a stall.

## Match reads

`GET /api/matches` uses a short, read-only repeatable-read transaction for the active game, latest sequence, previous result and last 24 deliveries of the active game. At rollover, `latestSeq` still identifies the final ball of the previous game. The new scorecard starts at zero with an empty recent list. The previous result remains visible separately. A guest can use the same cursor across the transition.

`GET /api/matches/:id/balls` accepts a decimal, nonnegative safe integer and defaults to zero. It captures the committed upper limit once, then queries `since < seq <= limit` in ascending batches of up to 500. Each query releases its connection before the client reads the batch. A Node readable stream produces a single JSON array inside the `balls` envelope and respects socket backpressure. Disconnects destroy the stream. A gap fails the request, or interrupts an already started response so a truncated history cannot parse as complete. Retry from the last applied sequence.

The public serializer selects the recorded facts and score separately from current commentary and its status. Checkpoint seeds, claim details and dispatch fields stay private. Redis availability does not affect the writer or match reads.

## Live deliveries

Fastify upgrades guest requests on its HTTP server with `ws`. Use `/ws?matchId=demo&since=125` for deliveries after 125. A match ID contains 1–64 ASCII letters, digits, hyphens or underscores. An omitted cursor starts at zero. Malformed or repeated parameters return HTTP 400. An unknown match closes with 4404. A cursor ahead of the committed match closes with 4409 and requires a fresh snapshot. The server rejects application messages with 1008, limits input to 1 KiB and 16 fragments, and disables compression.

The HTTP and WebSocket paths use the same serializer. Each JSON ball has top-level `type: "ball"`, integer `seq`, match, game, innings, participants, outcome, score, timestamp and commentary status. Only balls advance the sequence. A future commentary event can reference the original sequence without creating another delivery. Newly written balls also store `after` in their score JSON. It contains the active score, chase, prediction window and three players' figures, projected with the same code used for snapshots. This costs space per row and avoids re-scoring in the browser or fetching current state while replaying a past transition. Older rows retain their original shape.

### One dispatcher per active match

The simulator runs separately from the API. Its transaction queues a small PostgreSQL notification containing the schema, match ID and sequence. PostgreSQL releases it on commit. One dedicated pool connection listens while fans are connected. On failure it retries after 500 ms, backing off to five seconds, and rechecks active matches on each successful subscription. The schema distinguishes isolated fixtures sharing a database.

The first subscriber's watermark initializes the dispatcher. Each later subscriber gets its own history. A notification, a new listener or a 250 ms timer can wake the same serialized loop. Concurrent triggers set a pending flag. It rechecks `matches.latest_seq` and reads up to 64 rows at a time from the indexed history. Even if only the hint for 502 arrives after 500, the loop must validate and deliver 501 first. It serializes each row once, offers it to all subscribers and advances one step. A gap or failed read leaves the cursor in place for retry. Polling catches a lost final hint and stops with the last subscriber.

### Joining live traffic

1. Register the socket in buffering mode with its supplied cursor S. Only then read the committed watermark H.
2. Send S + 1 through H in order. A concurrent dispatch records only the highest pending sequence. PostgreSQL holds the buffered range, so reconnect memory stays bounded even during a long replay.
3. Skip anything already sent. Read any remaining range through that pending sequence, repeating if it grew during I/O. Overlapping first connections also catch up to the dispatcher's cursor if their watermark reads finished out of order.
4. Switch to live sends in the same synchronous step that observes no gap. A `{"type":"ready","matchId":"demo","through":125}` message confirms the sent cursor. It needs no client handshake. A later gap sends that socket back through ordered catch-up.

A socket gets 512 KiB of queued data by default. A replay can wait up to two seconds for space with no database connection held. A blocked live send, sustained replay overload or incomplete replay closes that socket with 1013. Resume from the last **applied** ball, since bytes queued by the server may never arrive. Other clients keep moving. A ping every 15 seconds detects a missing pong by the next tick. Shutdown sends 1001, allows one second for close, then terminates remaining peers before storage teardown.

Logs report active sockets, close codes, listener changes, periodic committed and dispatched cursors, lag, retries and slow readers. An API restart loses only local cursors. Reconnecting clients supply their own cursors and a new dispatcher starts at its first captured watermark. Simulation continues with no subscribers.

### Browser state

The guest screen reads a single coherent snapshot, selects `demo` and subscribes from its `latestSeq` over the same origin (`ws` on HTTP and `wss` on HTTPS). Any commit after that snapshot belongs to the socket's replay or live stream. Zustand stores the score and applied sequence together in memory. The browser validates each ball, skips duplicates and accepts only the next sequence for the expected game and innings. It replaces the active score from `after` without doing cricket arithmetic. It keeps 24 recent balls for the current game and holds the previous result separately.

For older balls without `after`, the browser keeps the visible score and reconnect cursor together while checking consecutive facts in a second bounded window. Once replay reaches the ready marker it requests one scorecard. If HTTP is ahead, the socket must fill the gap before the score changes. If play overtakes HTTP, the newest verified projection wins. A further legacy ball without figures can require another refresh. Only one request runs at a time. A disconnect discards unfinished recovery and replays from the last coherent cursor.

Each connection attempt has its own generation so old responses, timers and callbacks cannot replace newer state. On loss or a gap, the last good score stays visible. Retries start at 300–500 ms with jitter and double up to a ten-second cap. The browser tries again even if the offline hint persists. A future-cursor rejection requires a new snapshot. At sequence zero the first ready marker starts a ten-second wait for play. Reconnecting cannot restart that grace period or clear a stall. A page reload starts with a new snapshot. Offline reload is still pending.

Scrolling back or pausing holds the reading window while the live cursor continues. Only connection changes and selected live events such as wickets and over completions get polite announcements. Replay stays quiet.

### Distributed transport boundary

`published_at` stays null. Neither PostgreSQL notification nor a local socket write acknowledges distributed publication. A future ordered publisher can read pending rows, publish via Redis and mark success in order. Each API can feed those hints to the same dispatcher and keep PostgreSQL reconciliation for duplicates and loss. Distributed fan-out and Redis replay caching remain pending.

## T20 scoring

`startGame` uses the seeded Coast and Hills XIs. Names identify players within these fixed rosters. Coast bats first. Five bowlers rotate in order, so each can bowl at most four overs and never two in a row. `playDelivery` checks the requested innings and validates one outcome. It returns a new game, the delivery with its original participants and post-ball score, and separate over and innings end flags. Its delivery number counts attempts within an innings, including extras. Only the database writer assigns a public sequence.

Completed runs change ends on odd counts. A penalty or boundary allowance leaves the ends alone. The sixth legal ball switches ends after any replacement batter arrives. No-balls count as [balls faced](https://nswcusa.cricketnsw.com.au/app/uploads/2020/05/Scorers-Manual-130922-w-sheets.pdf#page=47), wides do not, and neither advances the over. Bowling figures count wide and no-ball deliveries while the extras breakdown counts runs. Byes and leg byes can leave a maiden intact. The scorecard derives overs, rates, batting status and the current partnership from integer counters and falls of wickets.

The simulation supports bowled, caught and lbw on ordinary legal balls. A run-out models a failed return to either original end before crossing, with no completed run or bowler credit. This is the only supported free-hit dismissal. Illegal balls carry a free hit forward. The demo excludes dismissals on illegal balls, mixed extras on a no-ball, overthrows and interruptions.

Ten wickets or 120 legal balls close an innings. The first card is retained while a fresh chase opens at one more than that total. Scoring stops at victory, including on a penalty alone. A winning boundary counts in full. See [ICC clauses 16.5 and 21.19 on winning runs and free hits](https://images.icc-cricket.com/image/upload/prd/rz8dfczzfiwa0pwzmcs3.pdf). Equal final scores stand as a tie. `nextGame` prepares a separate game only after a result.

`generateDelivery` takes the current innings and a separate Mulberry32 generator state. It draws twice per attempt, for the outcome and its details. Phase, wickets remaining, free hits and chase pressure affect the weights. These are simulation choices without player ratings or statistical calibration. A third consecutive illegal draw becomes a dot. To resume, save the returned 32-bit word and consecutive illegal count alongside the new game state in the same checkpoint. Reusing the original seed would restart the stream.

The shared `predictionWindow` returns just the upcoming over. The first attempt locks it even if illegal. No window exists during over 20 or after completion. A prepared innings opens over 1. The three buckets are 0–5, 6–10 and 11+ runs including extras, worth 10, 3 or 0 points by distance from the chosen bucket. Submission and settlement are pending.

## Authentication

Shared Zod contracts trim and lowercase email and strip unrecognized input. Signup explicitly selects the fan role. Argon2id uses a random salt and memory-hard hashing (19 MiB, two passes, one lane). Hashing happens before the insert. A unique email constraint and `ON CONFLICT DO NOTHING` resolve races without overwriting accounts. Unknown logins still verify a dummy hash. Each API process limits auth traffic by source IP to 20 attempts per minute. A trusted proxy and shared limiter will be needed before scaling out.

HS256 tokens contain a UUID subject, issuer, audience, issue time and 30-minute expiry. The Bearer guard validates these fields and the signature before reading the current role from PostgreSQL. Demotion takes effect on the next guarded request. Manual simulation checks this role before match lookup and accepts an empty request or `{}`. Client-supplied outcomes and query options are rejected. Logs omit request bodies and authorization headers.

Closing the account dialog clears and masks the unfinished password, cancels pending requests and invalidates late responses. An established session and the match subscription survive dismissal. The browser keeps the token only in React memory and reads its expiry for UI timing. Reloading requires login again. This avoids persistent browser storage, but injected scripts could still access a live session. Logout discards the local token. A copied token remains valid until expiry unless its key changes or the user is removed.
