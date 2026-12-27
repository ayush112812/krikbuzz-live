# Architecture

## Following a delivery

```mermaid
flowchart TD
  Fan["Browser · score, feed and applied cursor"] <-->|HTTPS and WSS| Edge["Caddy"]
  Fan --> Store["IndexedDB scorecard · Cache Storage shell"]
  Edge --> A["Fastify and WebSocket hub A"]
  Edge --> B["Fastify and WebSocket hub B"]
  Sim["Simulator and warm standby"] --> Writer["One locked match transaction"]
  Admin["Admin request at either API"] --> Writer
  Writer --> PG[("PostgreSQL · games, deliveries and outbox")]
  PG -->|Commit notification and sweep| Pub["Ordered publisher"]
  Pub -->|Cache and publish| R[("Redis")]
  Pub -->|Acknowledge after publication| PG
  R -->|Sequence hints| A
  R -->|Sequence hints| B
  PG <-->|Reads, writes and recovery| A
  PG <-->|Reads, writes and recovery| B
  PG <-->|Claim work and save checked output| Jobs["Commentary and recap workers"]
  Jobs --> Models["Server-side model adapters"]
  A -->|Ask and moderation| Models
  B -->|Ask and moderation| Models
```

Suppose a fan has applied ball 500. The active simulator locks the match, checks the deadline, scores the next attempt and advances the row counter to 501. It writes the ball, updates the game and cards, settles any finished over and records any innings ending together. A rollback leaves 501 available. Even the first delivery of the next game uses the same match counter.

After commit, the publisher writes the recent payload and sends a Redis hint before acknowledging the outbox row. A crash in between can repeat the hint. Both hubs independently read the committed range. If Redis disappears and only 502 is announced, PostgreSQL notification or polling still wakes each ordered dispatcher. Neither can skip 501. Only consecutive deliveries advance the browser cursor. See [joining live traffic](#joining-live-traffic) for the reconnect race.

The browser saves the public card, timestamp and matching applied sequence in a single IndexedDB transaction. An offline reload shows the saved time, disables writes and never schedules a submission for later. A newer match snapshot cannot silently replace the missing replay.

### What changes at 100,000 fans?

A [local payload sample](TESTING.md#local-payload-sample) measured a mean 1,597.17 UTF-8 bytes per ball at 2.5-second intervals. For one popular match, assuming every fan receives every delivery without compression, the estimates are as follows.

- Each burst moves about `1,597.17 × 100,000 = 159.7 MB` of application payload. Average throughput is `159.7 / 2.5 = 63.9 MB/s` or about **511 Mbit/s**.
- Finishing that burst within one second needs at least **1.28 Gbit/s** of aggregate payload throughput, even before allowing for transaction, dispatch and network latency. Framing, TLS, retransmission, heartbeats, chat, rankings, commentary and replay add traffic.
- Each socket has a 512 KiB queue cutoff. If all 100,000 approached it together, queued bytes alone could approach **48.8 GiB**. The cutoff bounds queue growth. The server does not allocate that amount up front. A slow reader gets a resumable close instead of silently losing balls.

Measure burst egress and queue growth first, alongside event-loop delay, send time, resident memory per connection, descriptor use, disconnects and the slowest receipt. Two hubs on one host share the NIC, CPU, proxy and failure domain. If egress or dispatch dominates, spread hubs and edge capacity across hosts and remeasure skew, keeping one ordered dispatcher per match on each hub.

Measure a reconnect storm separately. Track pool waits, repeated range reads, cache validation misses and time to ready. Coalesce identical immutable range reads and bound replay concurrency if database load dominates. Track prediction lock waits near the first ball, settlement duration and writer lateness. More hubs cannot remove that row lock. Keep the authoritative cutoff and test any admission or batching change against both orderings of the race. The [public run](TESTING.md#public-release-on-27-december-2026) tested 50 clients. These estimates do not establish capacity at 100,000.

The client and API share a strict health response contract. Vite serves the client on loopback and proxies relative API requests and WebSocket upgrades. No provider configuration enters the client.

## Single-host routing

In the production Compose topology Caddy serves the compiled SPA and proxies `/api`, `/ws` and their subpaths without rewriting queries. The SPA fallback never handles these routes. Caddy compresses ordinary responses and periodically flushes streaming history. WebSockets stay on their selected upstream until disconnect. Round robin lets a subsequent request or replay reach either process. The HTTP response header `X-Krikbuzz-Hub` identifies the selected service without changing response bodies. Proxy retries stay off. Removing client-supplied idempotency headers also prevents a transport from assuming an uncertain POST can safely repeat.

Caddy connects the external edge and the internal API bridge. The AI overlay adds a separate outbound bridge only to the generation services and both APIs. Production adapters accept fixed HTTPS origins. Only the test overlay loads a fetch shim, with all provider paths on an internal Docker network. Both Fastify processes listen on IPv4 inside their own containers. They trust exactly one hop from Caddy's fixed address on that bridge. Caddy writes the socket peer to the forwarding header and strips alternate client claims. A separate internal bridge links the APIs and workers to storage. Only the public overlay exposes host ports 80 and 443. The rehearsal overlay binds two high ports on loopback and uses local TLS. Do not add another forwarding proxy without revisiting the identity boundary.

Caddy checks `/api/health` once a second. A failed upstream can still lose an in-flight request during detection. Routing on the shared Redis dependency would remove both hubs during an outage, even though PostgreSQL can still serve guests and dispatch deliveries. Keep `/api/ready` as a separate dependency alarm. Authentication attempts and chat writes fail closed when Redis cannot reserve capacity. The chat history header `X-Chat-Mode` tells the browser when sending is disabled.

Each simulator has one PostgreSQL connection and the ordered publisher has three. Each hub retains four general connections including LISTEN and one reserved for live delivery. Worker probes use local progress timestamps without adding sessions. A successful simulator commit or locked check of the next deadline refreshes its timestamp. With the default overlay the two hubs, two writers, publisher, commentary and summary use at most 10 + 2 + 3 + 2 + 1 = 18 application sessions. Leave separate capacity for administration, maintenance and migrations. The publisher refreshes its own after a successful sweep with Redis available and no demo backlog. Use the database status command for the three-second cadence check. Separate processes on one machine still share its CPU, disk, clock, network and failure domain.

The production runtime role can read, insert and update application rows and use sequences. A separate migration role owns the database. Only APIs receive the shared signing key. Workers and tools use validated service names without reading local environment files. Persistent volumes hold PostgreSQL, Redis and Caddy state. See [operations](OPERATIONS.md) for startup order, monitoring, restore and rollback.

Fastify owns the storage lifecycle. Health always returns HTTP 200 with `{"status":"ok"}` while the server is accepting requests. Readiness runs a PostgreSQL query and a Redis ping concurrently and checks the subscription. Publisher progress is reported separately. Concurrent probes share the same work. A failure returns 503 and the next probe retries. Shutdown drains requests and releases both clients.

PostgreSQL is the durable store. Redis is replaceable. Compose binds development services to loopback on ports 15432 and 6379. The test profile uses separate containers, volumes and ports 15433 and 56379. Each database has its own non-superuser owner and password. The test verifies its identity before migrating.

## Match storage

| Durable record                   | Key and purpose                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| `users`                          | UUID, unique normalized email, password hash and current role                                      |
| `matches` → `games` → `balls`    | Match ID, then match plus game ID, with a separate match-wide sequence for each attempted delivery |
| `predictions`                    | Fan, match, game, innings and over identify one immutable choice. Settlement updates its points    |
| `chat_heads` and `chat_messages` | A per-match head assigns ordered message positions separately from the delivery cursor             |
| `innings_summaries`              | One row per match, game and innings, tied to its final sequence                                    |
| `ai_requests` and `ai_totals`    | Reservation ID and aggregated time buckets support shared admission across processes               |

Drizzle runs versioned SQL explicitly. Generate changes with `npm run db:generate` and review the SQL before migrating. A deferred foreign key in the migration lets the seed insert a match and its current game in one transaction. Only the transaction creating the match can seed the roster. Startup never replaces data.

`matches` owns the stable public ID, current scorecard, scheduling state and integer `latest_seq`. Each `games` row is keyed by match and game number. The primary key on `balls(match_id, seq)` orders replay across games. A PostgreSQL integer fits exactly in a JSON number.

Each ball records physical runs independently of bat runs and extras. Game and over indexes support statistics pinned to a game and sequence. Partial indexes cover unpublished balls, pending commentary, processing leases, unsettled picks and scored picks. The optional commentary worker reuses these same ball rows.

`users` enforces normalized unique emails and fan/admin roles. Predictions reference a user and game and allow one bucket per user, game, innings and over. Chat references the same owners. Each innings summary references a game and the final delivery in its match.

## Delivery transactions and recovery

The application checks out one PostgreSQL client before Drizzle starts a transaction. Drizzle binds all queries to that client, including rollback. The application releases it once, discarding it on any failure, even a failed BEGIN or rollback. The original operation error takes precedence over a cleanup failure. Existing outer transactions use savepoints. Migrations have the same connection ownership without the match deadlines.

General pool acquisition is bounded at 2 seconds and driver reads at 3 seconds. Match transactions set local PostgreSQL limits of 750 ms per lock wait, 2 seconds per statement and 5 seconds idle in a transaction. This gives the server time to cancel a blocked query before the driver deadline. A driver timeout alone cannot confirm cancellation. These settings do not change the listener session.

After an unconfirmed COMMIT the simulator checks the persisted deadline under lock on a new connection. An administrator receives a service error on uncertainty. Check the match history before submitting again. A new manual request after the cooldown can produce another ball because there is no request idempotency key.

`advanceMatch` locks one match with `FOR UPDATE` and reads its current game and PostgreSQL clock after acquiring the lock. It validates the checkpoint, generates one outcome and applies the reducer. The match update increments `latest_seq` with `RETURNING`. The ball, new checkpoint, game totals, schedule and any end-of-innings records commit together. A failure rolls the counter back too. The transaction makes no external calls. Every committed ball starts unpublished with commentary pending.

The versioned checkpoint in `matches.scorecard` holds the active game and generator. The initial seed is chosen once on creation. Only the exact old unplayed seed at sequence zero uses the original game's creation time to initialize its first random stream. The writer checks the roster, card totals, active players, target, game range and generator draw count before continuing. Invalid state stops progression and raises a redacted diagnostic. Reseeding never repairs or replaces existing state.

The final delivery keeps its own game, innings, participants and score. Each completed innings adds a single pending summary with its final sequence. The nullable `games.scorecard` column preserves the completed cards after the match advances. A finished game also records its result and end sequence. The same transaction prepares the next game with an incremented seed and start sequence, leaving its first delivery for the next tick.

The dedicated simulator awaits each attempt before scheduling another. An automatic attempt must be due under the lock, so a competing process sees the new deadline. Up to 500 ms of lateness keeps the original 2,500 ms cadence. A longer interruption schedules from the resumed delivery without catch-up. Manual play requires at least one second since any ball and moves the deadline to 2,500 ms after the new ball. The loop subtracts time since the locked clock read so it does not subtract the preceding queue or lock wait twice. The dedicated pool allows 250 ms to acquire a connection. Automatic writes limit lock waits to 180 ms and statements to one second. Timeouts start with a 40 ms retry delay. Other failures start at 250 ms and both back off exponentially. Shutdown drains in-flight work. The separate status check reads committed progress against the database clock. A missing delivery or a gap over three seconds flags a stall.

The production standby checks the same database deadline 125 ms later on each cycle. It can take over after a stalled or killed process without waiting for container startup. It executes the identical locked transaction and cannot award a second ball for the same deadline. The extra session and checkpoint read are the cost of covering a single process loss. Both processes still depend on the host and PostgreSQL. There is no change to the target cadence or planned inference count. Checkpoint validation remains complete because restoration took a small fraction of the 500 ms margin.

## Match reads

`GET /api/matches` uses a short, read-only repeatable-read transaction for the active game, latest sequence, previous result and last 24 deliveries of the active game. At rollover, `latestSeq` still identifies the final ball of the previous game. The new scorecard starts at zero with an empty recent list. The previous result remains visible separately. A guest can use the same cursor across the transition.

`GET /api/matches/:id/balls` accepts a decimal, nonnegative safe integer and defaults to zero. It captures the committed upper limit once, then queries `since < seq <= limit` in ascending batches of up to 500. Each query releases its connection before the client reads the batch. A Node readable stream produces a single JSON array inside the `balls` envelope and respects socket backpressure. Disconnects destroy the stream. A gap fails the request, or interrupts an already started response so a truncated history cannot parse as complete. Retry from the last applied sequence.

The public serializer selects the recorded facts and score separately from current commentary and its status. Checkpoint seeds, claim details and dispatch fields stay private. Redis availability does not affect the writer or match reads.

## Live deliveries

Fastify upgrades guest requests on its HTTP server with `ws`. Use `/ws?matchId=demo&since=125` for deliveries after 125. A match ID contains 1–64 ASCII letters, digits, hyphens or underscores. An omitted cursor starts at zero. Malformed or repeated parameters return HTTP 400. An unknown match closes with 4404. A cursor ahead of the committed match closes with 4409 and requires a fresh snapshot. The server rejects application messages with 1008, limits input to 1 KiB and 16 fragments, and disables compression.

The HTTP and WebSocket paths use the same serializer. Each JSON ball has top-level `type: "ball"`, integer `seq`, match, game, innings, participants, outcome, score, timestamp and commentary status. Only balls advance the sequence. A commentary event references the original sequence without creating another delivery. Newly written balls also store `after` in their score JSON. It contains the active score, chase, prediction window and three players' figures, projected with the same code used for snapshots. This costs space per row and avoids re-scoring in the browser or fetching current state while replaying a past transition. Older rows retain their original shape.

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

The guest screen reads a single coherent snapshot, selects `demo` and subscribes from its `latestSeq` over the same origin (`ws` on HTTP and `wss` on HTTPS). Any commit after that snapshot belongs to the socket's replay or live stream. Zustand stores the score and applied sequence together in memory. The browser validates each ball, skips duplicates and accepts only the next sequence for the expected game and innings. It replaces the active score from `after`. For the detailed scorecard, the writer and browser share one pure calculation of player figures, extras and dismissals. The browser starts from the snapshot cards and applies already scored facts in order using the fixed demo XIs. Only the server generates and scores outcomes. The closing delivery belongs to the outgoing innings. A chase retains the first card, and a new game replaces both. This keeps the wire projection small and avoids an HTTP read per ball. Variable rosters would require a roster in the snapshot. The browser keeps 24 recent balls for the current game and holds the previous result separately.

For older balls without `after`, the browser keeps the visible score and reconnect cursor together while checking consecutive facts in a second bounded window. Once replay reaches the ready marker it requests one scorecard. If HTTP is ahead, the socket must fill the gap before the score changes. If play overtakes HTTP, the newest verified projection wins. A further legacy ball without figures can require another refresh. Only one request runs at a time. A disconnect discards unfinished recovery and replays from the last coherent cursor.

Each connection attempt has its own generation so old responses, timers and callbacks cannot replace newer state. On loss or a gap, the last good score stays visible. Retries start at 300–500 ms with jitter and double up to a ten-second cap. The browser tries again even if the offline hint persists. A future-cursor rejection requires a new snapshot. At sequence zero the first ready marker starts a ten-second wait for play. Reconnecting cannot restart that grace period or clear a stall.

Scrolling back or pausing holds the reading window while the live cursor continues. Only connection changes and selected live events such as wickets and over completions get polite announcements. Replay stays quiet.

One match subscription sits above all five views. The paused feed and the current game each have a bounded delivery window. Chat and Predict mount on first use. Keeping them mounted preserves drafts, pending submissions and reading position across navigation. A pick stays tied to its account, game, innings and over. The detailed scorecard follows the current innings until a fan selects a completed one. Earlier games remain available as labelled recaps. The browser loads these only when the recap area is open.

### Offline scorecard

The built client stores one versioned IndexedDB entry keyed by the public match ID. A deferred writer coalesces replay bursts. It takes the active score, all available innings, recent deliveries, previous result and source time from the same applied model. The save time and cursor commit with those figures. Saving cursor 136 with figures through 135 would cause the server to resume at 137 and permanently omit ball 136 from the card.

Reads and writes check the shared schemas, card arithmetic, active players and sequence continuity. Each write compares the existing sequence inside its read/write transaction. Equal sequences keep their original timestamp. Only a socket rejection with code 4409 permits replacing a future cursor with a fresh snapshot. That transaction advances a local generation so older tabs cannot write the pre-reset history back.

On reopening, a saved display stays read-only until the normal replay and ready checks finish. HTTP supplies server clock calibration. The socket still starts at the saved sequence even if HTTP has already seen a later game. Missing or invalid storage falls back to the ordinary snapshot path. A storage open taking over 1.5 seconds disables persistence for that visit so a late read cannot replace play.

The production worker precaches only build-listed public files using integrity checks and credential-free requests. It serves the matching HTML for app navigations and never writes runtime responses. The browser waits for prior tabs to close before activating a replacement. Fan identity, picks, chat, questions and recaps stay outside both offline stores. The normal online reconciliation paths repair late enrichment.

### Publication and recovery

Migration 0003 takes the match table lock first and saves each existing `latest_seq` as `publish_after` in the migration transaction. A writer that already holds the lock completes first. A later writer waits and produces eligible work. New matches start at zero. The migration leaves historical `published_at` values null, preserves commentary and summaries and never reruns on publisher restart. Restart any older application processes when upgrading the schema.

A separate worker listens for commits. Startup, listener recovery and a non-overlapping 250 ms scan feed one drain per match. The partial index seeks the first null `published_at` above the boundary. An ordered prefix lets the worker calculate lag from that first pending row without counting the full history. Each drain processes up to 64 rows, rechecking the earliest pending sequence each time.

Before reading, the worker obtains a two-second Redis lease with a random token. A Lua script checks that token, updates the cache, then publishes only `{matchId, seq}`. Release also checks ownership. Redis calls run between database statements, outside transactions. An expired owner cannot publish under a replacement’s lease. A failed operation leaves the row pending. A crash after publication and before the database update can repeat a hint. The timestamp records a successful Redis operation even with zero subscribers. It cannot prove fan receipt.

Both API processes own a command connection and a distinct subscription to the same namespaced channel. Valid hints wake the existing dispatcher. Each hub verifies the PostgreSQL watermark and consecutive rows independently. Older hints cannot move a cursor backwards. Lost hints and disconnected Redis subscribers are covered by PostgreSQL LISTEN and polling. Either API can serve a reconnect from the same committed history, so sticky sessions are unnecessary.

### Replay cache

HTTP and socket replay first pin H in PostgreSQL. For up to 1,000 deliveries the Redis sorted set maps decimal sequence members to numeric scores and a hash stores their public JSON. The script trims both keys together, discards mismatched structures after eviction and expires idle keys after a day. A retry of a pending ball preserves completed text.

A hit requires the full ordered suffix through H, matching identifiers and validated public payloads. The publisher stores a SHA-256 digest of immutable public facts alongside its acknowledgement. A narrow PostgreSQL read checks those digests and current commentary fields. This costs a database round trip on hits while avoiding full score JSON reads. Missing acknowledgements, stale commentary, malformed values, timeouts and gaps all fall back to complete PostgreSQL replay. Live dispatch reads PostgreSQL directly.

### Resource limits and diagnostics

| Process                     | PostgreSQL slots including LISTEN | Redis connections |
| --------------------------- | --------------------------------: | ----------------: |
| Each Fastify API            |      4 shared plus 1 for dispatch |                 2 |
| Publisher                   |                   3, one listener |                 1 |
| Two simulators (production) |                                 2 |                 0 |
| Base production total       |                                15 |                 5 |
| Commentary (two lanes)      |                                 2 |                 1 |
| Summary                     |                                 1 |                 1 |
| With both workers           |                                18 |                 7 |

The dispatch pool serves only live watermark and delivery reads. The other four slots handle requests, replay and rankings, with one occupied by LISTEN while viewing. This leaves three for concurrent HTTP work on an active hub. A burst can queue those requests without putting the next live delivery behind them. All active matches on that hub share the dispatch slot. Both pools use the same deadlines and drain at shutdown.

A local stack with one simulator and no generation processes uses 14 PostgreSQL and five Redis connections. Redis has no offline queue, at most 128 outstanding commands per client, 500 ms connect and subscribe deadlines and 100–2,000 ms exponential reconnect delays. A missing reply closes the affected connection after 350 ms, or 120 ms for replay. Each fresh subscription triggers reconciliation. During a Redis outage, the writer continues and guests can follow the match. The publisher drains pending work after recovery.

Every 30 seconds hub logs report connection and cache counters, active sockets, slow readers, pool usage, dispatch position and how many balls were recovered by reconciliation. Publisher logs report the cutoff, latest commit, acknowledged prefix, pending count, delivery age and Redis state. Check both processes alongside readiness. Two processes on one host demonstrate horizontal fan-out. A host outage still takes down the entire local stack.

## T20 scoring

`startGame` uses the seeded Coast and Hills XIs. Names identify players within these fixed rosters. Coast bats first. Five bowlers rotate in order, so each can bowl at most four overs and never two in a row. `playDelivery` checks the requested innings and validates one outcome. It returns a new game, the delivery with its original participants and post-ball score, and separate over and innings end flags. Its delivery number counts attempts within an innings, including extras. Only the database writer assigns a public sequence.

Completed runs change ends on odd counts. A penalty or boundary allowance leaves the ends alone. The sixth legal ball switches ends after any replacement batter arrives. No-balls count as [balls faced](https://nswcusa.cricketnsw.com.au/app/uploads/2020/05/Scorers-Manual-130922-w-sheets.pdf#page=47), wides do not, and neither advances the over. Bowling figures count wide and no-ball deliveries while the extras breakdown counts runs. Byes and leg byes can leave a maiden intact. The scorecard derives overs, rates, batting status and the current partnership from integer counters and falls of wickets.

The simulation supports bowled, caught and lbw on ordinary legal balls. A run-out models a failed return to either original end before crossing, with no completed run or bowler credit. This is the only supported free-hit dismissal. Illegal balls carry a free hit forward. The demo excludes dismissals on illegal balls, mixed extras on a no-ball, overthrows and interruptions.

Ten wickets or 120 legal balls close an innings. The first card is retained while a fresh chase opens at one more than that total. Scoring stops at victory, including on a penalty alone. A winning boundary counts in full. See [ICC clauses 16.5 and 21.19 on winning runs and free hits](https://images.icc-cricket.com/image/upload/prd/rz8dfczzfiwa0pwzmcs3.pdf). Equal final scores stand as a tie. `nextGame` prepares a separate game only after a result.

`generateDelivery` takes the current innings and a separate Mulberry32 generator state. It draws twice per attempt, for the outcome and its details. Phase, wickets remaining, free hits and chase pressure affect the weights. These are simulation choices without player ratings or statistical calibration. A third consecutive illegal draw becomes a dot. To resume, save the returned 32-bit word and consecutive illegal count alongside the new game state in the same checkpoint. Reusing the original seed would restart the stream.

## Predictions and standings

The over strip retains all attempts, including extras, until six legal balls complete the over. A sixth legal delivery labelled `0.6` completes `1.0` overs. Its strip remains visible until the next attempt. The server can already accept a pick for the next over. Use the live window even when reading an older, paused feed. For example, a first wide leaves the count at zero legal balls but closes that over. Picks pay 10 for the exact bucket, 3 for either adjacent bucket and 0 for the opposite extreme.

The snapshot and the submission transaction use the same `predictionWindow`. After authentication, one read joins the current game to an existing pick for that fan, innings and over. It can only reject a repeat. This costs an extra read for a new pick and keeps committed repeats out of the writer's lock queue.

Every potential insert locks the same match row as the writer with `FOR UPDATE` and checks the window on the fresh row. The returned counters include any earlier committed delivery. The first attempt sets `over_started` even on a wide or no-ball. A prepared innings opens over 1 and there is no following over during over 20. The optional `X-Game-Id` pins a request across rollover because the three JSON fields alone can repeat. The composite primary key resolves duplicate submissions on different hubs without overwriting a pick.

This serializes different fans. Shared row locks allowed parallel picks in short bursts, but under continuous submissions the writer repeatedly waited for readers and missed its deadline. Keeping both paths in the exclusive queue protects the cutoff and lets the writer progress. No transaction upgrades its match lock.

After inserting the last delivery of an over or innings, the writer sums `total_runs` using that delivery's match, game, innings and over. The active game may already have changed. A single update applies the shared 10/3/0 awards to pending picks, including shortened overs. A second update at innings end voids untouched future overs. Both roll back with the ball. Repeating settlement leaves the original points and timestamp unchanged.

One PostgreSQL statement reads the current game, its watermark and scored totals. Equal totals share a rank (1, 1, 3), with UUID ordering within each tie. Optional personal receipts use that same snapshot. Only public rows go over the socket.

Live and Predict share the score and socket. The browser binds each selection to the visible game, innings and over. It disables submissions while disconnected or awaiting a response and never retries a POST automatically. Rejoining, a conflict or an uncertain response triggers a new read. When a pending over ends the browser also refreshes the signed-in fan's receipts, since void picks and zero points can leave public ranks unchanged. Only ball frames advance the replay cursor.

Accepting a pick leaves the delivery watermark unchanged. A delayed board response can therefore be missing a pick even at the same sequence. The view merges the last four receipts by game, innings and over. A settled or void receipt wins over a pending confirmation. Switching account or game starts a fresh view.

After dispatching a closing ball each hub asynchronously checks the standings, coalescing boundaries during catch-up. Unchanged standings produce no frame. Failed reads retry on reconciliation. Redis loss follows the normal PostgreSQL delivery recovery path. A `leaderboard` frame has `matchId`, `gameId`, `through` and `leaderboard`. It has no ball sequence. A large board or tight send budget can replace the list with `null` to request an HTTP refresh. Replaying sockets skip these frames and refresh after `ready`. This keeps ranking queries outside delivery publication. Aggregating the full game each time trades simplicity for a larger read as participation grows.

## Fan chat

Five attempts per authenticated user fit in a rolling ten-second window across both APIs. The sixth returns 429. A moderation block returns 422. Unavailable moderation returns 503. Neither path writes a chat row or publishes a message.

Authentication supplies the account ID and current display name. A short match read captures the intended game before moderation. The shared Redis script reserves a unique attempt using Redis time, expiry and a separate HMAC of the chat scope and user ID. A reconnect or a change of API cannot reset the allowance. Both APIs must share a signing key and namespace. An unavailable limiter closes sends. Loss of Redis data resets the ten-second window.

The moderator receives the untrusted text as a separate user message. The policy covers abuse, threats, hate, harassment and cricket context in English, Hindi and mixed or Romanized Hindi. The Groq adapter requests strict structured output. A completed response must pass envelope checks and the policy accepts exactly one `allow` or `block` decision. There are six local slots per API subject to a tighter shared provider allowance, no waiting queue or automatic retry, a four-second deadline and a 16 KiB response limit. Disconnect and shutdown cancel outstanding reviews. Malformed output, refusal, timeouts, provider errors and saturation fail closed. No pool client or lock spans inference. An AI block is final. After an AI allow, a bounded check for explicit personal abuse normalizes Unicode, common substitutions and separated letters. It requires whole phrases and avoids isolated cricket words. It can still miss contextual harassment or overblock quotes. Neither a local match nor an outage can admit a message.

Only an allowed message starts a short insert transaction. It references the captured game even after rollover. PostgreSQL allocates identity values before commit, so a second transaction can commit a larger ID first. A trigger increments the match's `chat_heads` row under a transaction lock and assigns that position to the message. Rollback undoes both changes. This serializes inserts per room on a separate row, leaving the cricket writer and prediction cutoff alone. Migration assigns existing rows a stable prefix. Treat messages as append-only.

After commit, a Redis hint carries only the match ID. Each active room drains PostgreSQL in consecutive 40-row pages once per hub, with a 1.5-second repair poll and a wakeup on resubscription. Chat uses the existing general pool and Redis connections. Live delivery retains its dedicated session. Hints can repeat or disappear. Browsers merge HTTP acknowledgements, history and `chat` frames by ID, order by position and resync on reconnect. Chat cannot advance the ball cursor or standings watermark. No send is automatically repeated after an uncertain acknowledgement. A manual repeat is a new attempt and can create another message.

A socket sends chat only within the first quarter of its buffer budget and standings within half. Under pressure the hub holds at most one `chat_sync` position and one leaderboard refresh marker for that reader. Ball replay and the existing slow-reader cutoff still apply. The browser keeps up to 80 current messages and freezes a bounded copy while reading older posts. After two catch-up pages it can return to the newest window. HTTP clients needing every message can continue paging by position.

## Commentary and inference

The writer commits delivery facts with a null line. The simulator, publisher, predictions and board never call a provider. The optional worker uses `demo`, the continuous match. In one short transaction it locks a due ball using `FOR UPDATE SKIP LOCKED`, reserves one request, and records its UUID, claim time and incremented attempt. A denied reservation consumes no attempt. It releases the connection before inference. Each lane has at most one outstanding call. Stopping aborts the fetch and any response read.

The default selection prefers the newest due row among the last 24 sequences created in the past 120 seconds. Both bounds apply across game changes. This trades historical coverage for fresh work during overload. The worker repairs one expired lease per pass even outside that window. The continuous profile persists an activation cursor per queue. Only later sequences are eligible automatically. At least one commentary lane remains dedicated to live work. Another checks live work first and then older pending jobs in ascending order. An outstanding live retry or processing lag suspends this catch-up. One-sequence backfill is also metered. Recovery has a separate rolling allowance inside the same provider, model and feature ceilings. Completed rows cannot be claimed.

Completion accounts for the reservation even if ownership has changed. Only a processing row with the matching match, sequence and UUID inside the 30-second lease can accept a success or a failure. A transient failure schedules another attempt with jitter after 3–6 seconds, then 12–24 seconds, respecting longer cooldowns. A crash consumes its attempt. The next worker returns expired work to pending or records a failure on the third attempt. A permanent fault or exhausted retries leave a failed row with null text. Failed rows require operator investigation. The delivery requirement remains open for every missing line.

Successful and terminally failed updates append a unique `(match_id,seq,failed)` reference to `commentary_events` only after the conditional update returns a row. A separate advisory transaction lock orders the position allocation through commit. A later delivery can finish first. Rolling back a completion also rolls back its position. An operator may authorize one extra attempt for a terminal failure. An immutable failure event retains its position. A later success receives a new position and supersedes that failure in the feed. The retry record preserves the original attempt count. The stable Redis hash entry is replaced after commit only when both cache structures contain that sequence. A lost patch or stale publication can cause a cache miss. PostgreSQL validation prevents stale replay.

The active dispatcher captures the commentary position with the delivery watermark. Once per second, each hub independently reads up to 64 consecutive terminal references on the ordinary pool. Polling costs one indexed read per active match per hub and avoids depending on another broker or a working Redis link. Each subscription holds at most 64 lines while replaying or congested. A frame contains only `type`, `matchId`, `seq`, `commentaryStatus` and `commentary`. Clients can see duplicates across replay and live traffic. The browser merges by sequence within the demo, buffers early lines, pins paused entries and reconciles up to 25 visible pending sequences on ready and every 30 seconds via `GET /api/matches/demo/commentary?seqs=1,2`. This read returns terminal entries only. Full ball history always includes the current status. One database completion cannot guarantee a single remote charge or exactly-once socket delivery.

### Grounding

The prompt projects only the recorded delivery. Its original post-ball score determines the chase, innings end and result, even when the next active game has started. The next striker can come from that delivery's immutable projection inside the same innings. Surnames come from the validated simulator roster. Wides, no-balls and completed runs have distinct vocabulary. A compact grammar licenses opening and closing clauses for this particular ball. The model composes the sentence. The validator requires a single field and an exact legal combination including punctuation and numbers. It rejects additional facts, instructions, markup and unsupported names. This conservative approach can sound repetitive and reject valid paraphrases. There is no fallback prose. The UI renders the score independently.

For compact mode the model selects a letter from a short list of complete lines composed from the same verified clauses. Possible lines change with the delivered outcome, striker and innings context. Cloudflare receives a JSON object request. Groq uses a strict enum. Reject any invalid key or extra field. No selection is made locally on failure. Human evaluation is needed to judge naturalness and repetition.

### Shared reservations

The two 20B features have separate request budgets, but a permanent model error can disable both. During [public verification](TESTING.md#public-launch) a recap request set an infinite configuration cooldown on Groq 20B. The next chat failed closed before any new moderation call. Stored chat remained readable. The 120B planner and Cloudflare commentary continued. This distinction matters for incident response. Polling health proves the worker is running. Check actual completions, terminal jobs and model cooldowns to establish feature availability.

The Groq adapter reads at most 16 KiB, including on HTTP 400. Only the exact error pair `invalid_request_error` and `json_validate_failed` on that status identifies a failed generation. This and HTTP 422, a refusal, length stop, malformed or incomplete output and rejected editorial selections are local validation failures. Fixed diagnostic labels distinguish them in logs. No provider explanation or generated fragment is logged. A mismatched model, other 400s and unsupported requests keep the model stop. Credentials and 429 affect the provider. Retry delays and unknown usage still apply across processes. No permanent stop expires on restart.

Both API processes, the worker and opt-in smoke checks share the same database and limits. An advisory transaction lock per provider serializes admission across processes. Independent providers have separate ledgers within the same table and separate cooldowns. Indexed reservations use PostgreSQL time for rolling 60-second and 24-hour request and token totals. Each check applies provider-wide, model and feature ceilings. Model caps never add to the organization allowance. In development daily limits use percentages of the lower cap, rounded down for requests and tokens. Concurrency rounds to the nearest slot with a minimum of one. Global and model slot limits still apply.

Migration 0007 maintains per-provider, model, feature and recovery totals for 15-minute periods. A PostgreSQL trigger updates them in the same transactions as the raw ledger. The query sums complete periods plus individual requests from the partial edges, leaving the most recent minute raw for sliding-minute and in-flight checks. One statement timestamp anchors every interval. Never truncate the underlying ledger or edit the totals separately. Restore the two tables together.

The continuous profile assigns explicit feature caps instead of development shares. `AI_<PROVIDER>_<MODEL>_*` overrides model defaults and `AI_<PROVIDER>_*` overrides provider defaults. Use uppercase with each punctuation character replaced by an underscore. The five settings are RPM, RPD, TPM, TPD and CONCURRENCY. See [the split-provider example](ops/ai-limits.example). Denied work consumes no attempt. A lost reply keeps its full reservation until it ages out of each rolling window.

The default daily split is 60% commentary, 30% moderation and 10% Ask. Commentary and moderation retain their percentage minute limits. Ask uses explicit rolling minute limits of one request and 6,000 tokens. Applying 10% to the default 8,000 TPM would allow only 800 tokens, too few to reserve one structured question. The minute allowances can overlap, so bursts compete for shared headroom. All three ceilings apply even to the first request. A daily allocation smaller than a request denies it. Raising one cap cannot bypass a smaller one.

Each provider reservation estimates input conservatively from the UTF-8 byte length of the entire request plus 256 units of overhead and adds the completion cap. For continuous mode the rolling daily cost check uses published input and output prices in nanodollars and values unknown tokens at the higher output rate. This conservative estimate excludes credits, taxes, subscription charges and external traffic. It is not a billing guarantee. Reported prompt and completion tokens replace the estimate, including on billed invalid generations when available. Unknown usage retains the full reservation. Lost calls occupy a slot for 30 seconds. A provider may continue computing after client cancellation. These controls cannot observe other applications or independent databases sharing the account. Leave headroom for them and verify provider-side controls.

The small server adapter accepts a structured prompt and cancellation signal. Groq uses non-streaming [strict JSON Schema](https://console.groq.com/docs/structured-outputs), low [reasoning effort](https://console.groq.com/docs/reasoning), and [max_completion_tokens](https://console.groq.com/docs/api-reference). Only one stopped, non-refused completion within 16 KiB can pass validation. Errors, reasoning and provider metadata are never sent to the feed. There is no automatic switch. Innings summaries remain separate pending jobs.

### Per-delivery model decision

The preferred worker sends the same compact prompt used in the owner comparison. Its system message requests an editorial choice in JSON. Its user message contains only lettered sentences derived from the current delivery and its immediate resulting score and strike context. Sequence rotates the ordering. No chat, surrounding deliveries, identities of fans or outside facts enter this request. The model chooses which wording and available fact to emphasize. The server accepts exactly one allowed key and persists the corresponding complete sentence. There is no cached default answer, automatic paid fallback or inference in the scoring transaction.

This is constrained model selection. The text of the options is deterministic. A reviewer requiring the model to author new prose may consider selection insufficient. Changing the prompt to request free composition would invalidate the measured comparison, expand the validation surface and require new authorized cost and quality evidence. Keep pending, invalid and failed generations visible.

For example, a recorded single off Khan can move Das onto strike. The compact request offers two to four complete lines, keyed from A, and the model returns a choice such as `{"pick":"C"}`. Six completion tokens was the observed mean for that JSON decision. The configured limit is 16. The worker validates the single key against the choices captured at claim time. The em dash and player names come from the original candidate, never from a later score. Even if another delivery commits first, only the matching claim and sequence can accept the selected line. Redis, HTTP, WebSocket replay and the feed use that same text.

## Innings summaries

The writer commits the final delivery, completed card and unique job for the match, game and innings together. Migration 0006 adds the lease owner, attempt count, next eligibility and unique indexes on final sequence and terminal position within a match. The delivery writer does no new network work. In continuous mode the worker prioritizes recent innings, then uses the recovery budget for older eligible work after the persisted summary cursor. It pauses historical claims during live commentary lag.

A worker locks one eligible job with `SKIP LOCKED`. It reads the archived game and the delivering innings through its final sequence. It replays scored outcomes with the cricket engine, verifying individual attribution, complete sequence range, final card and score. The claim and shared reservation commit together. No database connection is held over inference.

Offer up to seven verified subjects. Batting and wicket leaders include ties. Next come the largest stand of at least 20 runs, the highest complete over, a scoreless opening over in a scoreless innings, a run-out, bat boundaries and extras. Equal stands or overs use the earliest example. Short chases can cite final participants and legal ball count. Each reference spans the checked aggregate or specific event.

The model selects an optional phase, a score-first or result-first lead, and an ordered three-letter code. Each code names three distinct subjects. Overlapping groups of three offer all six permutations per group without listing every possible triple. A strict schema and a second server check accept only the options for this innings. The renderer supplies both the target and outcome on a chase, varies phrasing with the selected lead and attaches the original sequence ranges. Missing or invalid selections yield no AI text.

Migration 0008 adds only the `summary_retry` table. A locked failed row stays visible while a single operator-selected attempt holds its lease. Its reservation, prior attempts and old position are recorded atomically. A failure or expired lease consumes the approval. Success moves the same row to a new terminal position. A hub can pass a vacated position only after checking the retry record and the corresponding later ready row. A ready HTTP result supersedes an old failed socket event. No change to the delivery cursor, activation boundary or public message format is needed.

The reservation ID identifies the lease. Late responses still incur usage. Only the unexpired owner can publish. A separate transaction lock orders terminal positions by commit. Redis wakes both hubs. A three-second poll through the ordinary pool also reconciles consecutive positions in pages of eight. Each socket waits for the corresponding delivery and bounds pending recaps at eight. Only balls advance replay. While recaps are open, the browser refreshes the page on entry, reconnect, transition and every 30 seconds. Sorting by final sequence keeps a late result in its own game.

## Ask the Match

Voice is an optional input to the same form. A user gesture starts one browser recognition session, limited to 15 seconds with up to four seconds for a final result after Stop. Browser speech services may process audio remotely. The app receives text only. It holds a draft and one undo in React state. Typing, leaving Ask, hiding the page, losing connectivity or changing games invalidates the session before aborting it. A draft carried across games requires editing or explicit reuse. Only form submission captures a match snapshot and can incur inference cost.

Both APIs accept guests. A supplied Bearer credential must validate. Redis admits five attempts per rolling minute using the HMAC of the peer IP in a separate scope. Forwarding trust matches the authentication routes. Development users and guests share the peer window. In continuous mode verified fans have separate five-per-minute user windows under a second ceiling of 30 signed-in attempts per minute per peer. Loss of Redis data resets this short window. An unavailable limiter fails closed.

One PostgreSQL statement joins the match to its active game and pins the validated checkpoint, roster, status, start sequence and latest committed sequence. The delivery that ended an innings belongs to the old card. Immediately after rollover the new game can have an empty range even with a positive match sequence. No connection, lock or transaction spans inference. A single subsequent query reads only immutable facts for that match and game between the captured start and `asOfSeq` inclusive. The engine bounds this to 720 attempts. A gap fails the request. Both statements use the ordinary pool. Every operation shares the captured cards and the same ordered rows.

The server binds explicit roster, team, innings, phase, over, label and sequence references. Obvious credential requests, injections, external facts and unsupported premises can be refused before inference. One metered call receives a separate user message containing only the question, team names and matched players. It classifies answerability and proposes up to three operations with a metric and named batting or bowling roles. Closed fields, the metric for each operation, name order, question cues, scope and ranges are checked locally. Sorting and result size are fixed by each operation. Missing or conflicting references can require clarification. These conservative checks can reject paraphrases or compound questions. They cannot guarantee real model interpretation.

For team totals the server binds a single perspective for both lookup and wording. Wickets taken and extras conceded belong to the bowling side. Wickets lost and extras received belong to the batting side. The captured opening card determines which innings that side played in the requested role. A conflicting innings or unclear team role requires clarification. A team wicket includes a run-out, while a bowler earns no credit for it. The extras result gives both delivery count and runs.

A general batting or bowling ranking can use runs or wickets respectively only when the model selects the matching leader operation. The answer names that interpretation. Explicit metrics take precedence and conflicting plans require clarification. Fielder identities are absent from the delivery record, so the server can explain that limit before planning. Invalid model output retains the generic 503 body and sets `X-Ask-Error` to `invalid-plan` so the client can suggest rephrasing without exposing provider details.

| Operation             | Calculation                                                                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_match_state`     | Active score, score through a specified legal ball, wickets, crease, bowler, rates, target, runs needed and legal balls left                                     |
| `get_leaders`         | All ties for bat runs, strike rate, fours, sixes, bat boundaries, dots faced, credited wickets or lowest economy. Compare exact rates with positive denominators |
| `get_player_stats`    | Named player's batting or bowling figures from the engine card                                                                                                   |
| `get_over_stats`      | Over 1–20, most recent N completed overs or all highest scoring complete overs                                                                                   |
| `get_phase_stats`     | Powerplay 1–6, middle 7–15 or death 16–20, marking partial periods                                                                                               |
| `get_extras`          | Deliveries and runs separately, optionally by type, innings, over or bowler                                                                                      |
| `get_dismissals`      | Last, named or listed falls with team score, manner and sequence. Run-outs have no bowler credit                                                                 |
| `get_partnerships`    | Current or largest stands including extras, through the wicket delivery                                                                                          |
| `get_head_to_head`    | Named batter's bat runs and balls faced against a named bowler. Wides excluded                                                                                   |
| `get_streaks`         | Consecutive attempts within an innings. Dots include scoreless wickets. Bat boundaries exclude all-run fours and byes                                            |
| `compare_innings`     | Totals at an equal number of completed overs or for the same completed phase                                                                                     |
| `get_delivery_events` | Latest ball, last six, four or wicket, exact sequence, feed position or completed over                                                                           |

The local API derives a feed position from the delivery's own innings. Subtract one from the stored legal count for a legal delivery and zero for an extra that did not advance it. Divide that prior count into groups of six and add one to the remainder for the attempted ball. A wide and the next legal ball can both be `15.4`. Ask lists every attempt through the captured sequence in order. If both innings contain the position, Ask requests the innings. An explicit sequence selects just that record. The planner cannot supply a replacement position or sequence.

The sixth ball at `15.6` completes `16.0` overs. A request for `16.0` selects that legal delivery even after a wide. A score after 94 legal balls or `15.4` overs includes runs and wickets only through the 94th legal delivery. Evidence retains each sample's **completed** overs. The [recorded deployment](TESTING.md#public-release-on-27-december-2026) used completed overs for event lookup too and could miss attempted balls.

Leaders, named figures, matchups, highest stands and overs, streaks and delivery lookups default to this game. The current innings is the default for the score, ordinary over and phase questions and aggregate extras. Explicit team and innings filters narrow the scope. All answers are rendered in code. Evidence gives the scope, source, checked range and up to four sample sequences per operation. A verified zero, absent event, unavailable statistic and service failure have different meanings. The model supplies no answer text, SQL or executable action. No answer cache or automatic retry is used.

For `get_leaders` with `dotsFaced`, count legal deliveries with zero team runs by the striker's full roster name. Names are unique in a game. A scoreless wicket counts even when the non-striker is run out. Wides, no-balls, byes and leg byes do not count. No legal deliveries gives `missing`. Legal deliveries without a dot give `empty`. The evidence spans the selected deliveries and samples only leaders' dots. A ranking without a clear batting or bowling perspective needs clarification. Dots bowled are outside this ranking. Use `get_streaks` with `dots` for consecutive dots across batters in an innings.

Ask checks a small set of complete English phrases after admission and snapshot capture. Standalone insults get a respect reminder. Dismissals and clearly unrelated requests such as asking for a joke get a match example. Both return `unsupported` with an empty evidence list and spend no inference budget. The form keeps the draft editable, omits those phrases from the answer and never reads a pending draft into the live status text. A new submission clears the last card. Editing alone keeps a legitimate result labelled with its original question and snapshot.

This check is intentionally narrow. Mixed questions and unfamiliar wording still use the normal safeguards and planner. A clarification or a service failure says nothing about abuse. Fan Chat has its own moderation policy.

## Authentication

Shared Zod contracts trim and lowercase email and strip unrecognized input. Signup explicitly selects the fan role. Argon2id uses a random salt and memory-hard hashing (19 MiB, two passes, one lane). Hashing happens before the insert. A unique email constraint and `ON CONFLICT DO NOTHING` resolve races without overwriting accounts. Unknown logins still verify a dummy hash. Both APIs share 20 signup or login attempts per source IP in a rolling 60 seconds. A Redis script uses server time, prunes expired entries and reserves a unique request ID atomically. The key contains an HMAC of the scope and IP. Rejected attempts return 429. If Redis cannot confirm capacity, authentication returns 503. Losing Redis data resets the window. Direct local access ignores forwarding headers. Local Vite traffic shares its loopback address.

HS256 tokens contain a UUID subject, issuer, audience, issue time and 30-minute expiry. The Bearer guard validates these fields and the signature before reading the current role from PostgreSQL. Demotion takes effect on the next guarded request. Manual simulation checks this role before match lookup and accepts an empty request or `{}`. Client-supplied outcomes and query options are rejected. Logs omit request bodies and authorization headers.

Closing the account dialog clears and masks the unfinished password, cancels pending requests and invalidates late responses. An established session and the match subscription survive dismissal. The browser keeps the token only in React memory and reads its expiry for UI timing. Reloading requires login again. This avoids persistent browser storage, but injected scripts could still access a live session. Logout discards the local token. A copied token remains valid until expiry unless its key changes or the user is removed.
