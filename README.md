# Krikbuzz Live

Krikbuzz Live is a mobile cricket match centre for following a simulated T20 game. If the connection drops, the open page keeps the score and catches up from the last delivery, even across games.

## Project status

Open the [live match](https://krikbuzz.in) or check [API health](https://krikbuzz.in/api/health). Guests can follow the simulated T20 scorecard, ball-by-ball feed, leaderboard and chat history. Guests can also use Ask the Match. Sign up as a fan to predict the next over. The full delivery history is available over HTTP.

The owner reports normal service restored following the [launch incidents](TESTING.md#groq-incident-and-local-repair). Offline scorecards are a local release candidate. Public HTTPS verification is pending.

## Offline scorecard

In the production build, visit online in a normal browser and wait for **Available offline**. Close the tab, disconnect and reopen the home page in the same browser profile. **Scorecard** shows the saved game, sequence and local save time. Select either available innings for batting, dismissals, extras and bowling. Reconnect to follow missed balls. A paused feed keeps saving the current score. Sign in again after reloading. No offline submission is queued.

The first visit needs a connection. Private browsing, storage restrictions, eviction or clearing site data can remove offline access. A very recent delivery may still be saving when the page closes. A cached shell alone can only explain how to get a scorecard. The development server keeps hot reload and skips worker registration.

To try locally, start the development services below, then run `npm.cmd run build` and `npx.cmd vite preview client --port 4173` in a second terminal. Open [the built client](http://127.0.0.1:4173/). See [browser checks](TESTING.md#offline-scorecard) and [worker rollback](OPERATIONS.md#offline-shell-updates).

## Run locally

Use Node.js 24, npm 11 and Docker Compose v2 with Linux containers and support for `up --wait`. Start Docker and leave loopback ports 15432, 6379, 3000 and 5173 free. Run these commands from the project root in Windows PowerShell. On macOS or Linux use `npm` in place of `npm.cmd`.

```powershell
npm.cmd ci
docker compose up -d --wait
npm.cmd run db:migrate
npm.cmd run db:seed
npm.cmd run dev
```

The local migration command builds the shared workspace before loading the database schema. It is safe to repeat against the same local database.

The seed creates `demo` and its first game once. Rerunning it preserves existing state. Open [the match](http://127.0.0.1:5173). Open **Account** to sign up or log in. Find **Server diagnostics** at the foot of the page. Logging out, reloading the page or reaching the 30-minute expiry clears the browser session. [Health](http://127.0.0.1:3000/api/health) checks the API. [Readiness](http://127.0.0.1:3000/api/ready) also checks PostgreSQL and Redis.

Local defaults work without a configuration file or cloud keys. See [.env.example](.env.example) for optional settings and reserved provider fields. The example passwords are for local development only. Set `DB_PASSWORD` before the first database start if overriding it. PostgreSQL retains its roles on the named volume.

`npm.cmd run dev` starts the client, one API, one simulator and an ordered Redis publisher. The simulator targets one delivery every 2.5 seconds even with no browsers open. Use `npm.cmd run simulator` to run just the writer after migration and seeding. `npm.cmd run simulator:status` reports the latest committed sequence and delivery time, and exits nonzero if the demo is missing or stalled.

For two independent API and WebSocket processes, use `npm.cmd run dev:distributed` in place of `npm.cmd run dev` after migration and seeding. Vite proxies to the first API. The two direct loopback ports default to 3000 and 3001. Set `PORT`, `PORT_B`, `INSTANCE_ID` and `INSTANCE_ID_B` to change them. Both APIs share one temporary signing key unless you supply `JWT_SECRET`. Keep `REDIS_NAMESPACE` identical across the APIs and publisher. Use `npm.cmd run publisher` to start just the publisher.

Stop the local processes with Ctrl+C. Restarting resumes from the last commit without filling in missed time. Run `docker compose --profile test stop` to stop the containers and retain their data. See [testing](TESTING.md) and [architecture](ARCHITECTURE.md).

## Accounts

`POST /api/auth/signup` takes `email`, `name` and an 8–256 character `password`. `POST /api/auth/login` takes `email` and `password`. Both return a token and a public user profile. Public signup always creates a fan. Both routes share 20 attempts per IP per minute across the APIs. A Redis outage makes signup and login temporarily unavailable. Guest scores and replay continue from PostgreSQL.

For a controlled local account, set `ACCOUNT_EMAIL`, `ACCOUNT_NAME` and `ACCOUNT_PASSWORD` privately in the ignored root `.env`. Run `npm.cmd run account:create -- admin` or `npm.cmd run account:create -- fan`, then remove those three values. The command never updates an existing account. There is no public admin signup.

By default, restarting the local API invalidates tokens. To keep sessions valid across restarts, supply a private, randomly generated `JWT_SECRET` of at least 32 characters. The production setup generates a 32-byte key encoded in hexadecimal.

## Production stack and local TLS

See [operations](OPERATIONS.md) for the isolated rehearsal, safe release preparation, host setup, backups and recovery. With Docker running and the browser installed, use `npm.cmd run test:production` for the loopback HTTPS and WSS check. It builds the locked workspaces and runs compiled code behind Caddy with two API processes, a simulator with a warm standby, one publisher, PostgreSQL and Redis. The separate local and public overlays keep public ports and public certificates out of rehearsal.

Guest access needs no account. The base production definition disables inference and shows previous chat messages in read-only mode. A separate [AI overlay](OPERATIONS.md#production-ai-activation) requires spending approval and private runtime files. Run `npm.cmd run test:production-ai` for the isolated mock rehearsal.

## Follow the demo

With `npm.cmd run dev` running, open a second PowerShell terminal. The first request returns the current game, scorecard, next prediction window and up to 24 recent deliveries. The second reads everything committed after that snapshot.

```powershell
$api = 'http://127.0.0.1:3000/api/matches'
$demo = (Invoke-RestMethod $api).matches | Where-Object id -eq 'demo'
$demo | Select-Object gameId, innings, runs, wickets, overs, latestSeq
Start-Sleep -Seconds 6
(Invoke-RestMethod "$api/demo/balls?since=$($demo.latestSeq)").balls | Select-Object seq, gameId, innings, overs, eventLabel
```

`GET /api/matches/demo/balls` defaults to sequence zero. Save the last applied sequence for later reads. History continues across games. A cursor at or above the latest sequence returns an empty array.

To verify manual play, create a local admin as described above. In an API client, log in and use the returned token as the Bearer credential for an empty `POST /api/matches/demo/simulate`. A successful response contains the committed `seq`. A fan receives 403. A request within one second of a delivery receives 429. Wait at least one second and retry. The server chooses the outcome and schedules the next automatic delivery.

## Predict an over

Open **Predict** to see the batting team, innings, upcoming over and live ranks. Log in, select a run range and choose **Confirm prediction**. Your pick stays visible while the over is in play. When it ends, check the actual runs, points and your rank. **Live** returns to the current over, players and ball feed. **Scorecard** shows the full batting and bowling tables for each innings of this game, extras and fall of wickets. Select a completed innings to keep reading it while the chase continues.

Read `predictionWindow` from the match. During play it identifies the following over. Between overs it identifies the one about to start. The first delivery locks an over, even a wide or no-ball. While over 20 is in play, wait for the next innings.

Send a Bearer token and JSON such as `{"innings":1,"over":2,"bucket":"6-10"}` to `POST /api/matches/demo/predictions`. Use exactly `0-5`, `6-10` or `11+`. A 201 response confirms a single, final pick. Send the optional `X-Game-Id` header from the window to reject delayed requests after rollover. Without it the server can only identify the current game.

Extras count. An exact range earns 10 points, a neighboring range earns 3 and the remaining range earns 0. A shortened over counts at its actual total. An unplayed over is void. Scores reset with each new game.

`GET /api/matches/demo/leaderboard` returns 200 with the game ID, delivery watermark and ranked fans. Ties share a rank. A valid Bearer token adds only your last four picks from the current and preceding game. Refresh after reconnecting or a conflict. Invalid input returns 400, missing required or invalid credentials 401, an unknown match 404, duplicate or closed picks 409 and unavailable storage 503.

## Fan chat

Open **Chat** to read recent messages alongside the score. Scroll up to pause the conversation and choose **New messages** to catch up. Messages stay with the match across games. A message from a previous game carries its game number.

`GET /api/matches/:id/chat` returns the most recent 40 messages in ascending order. Pass `?since=<position>` to read up to 40 subsequent messages and follow `hasMore`. Use the last chat position independently of the ball sequence. Each message includes `id`, `position`, `matchId`, `gameId`, `userId`, `displayName`, `text` and `createdAt`.

Send `{"text":"What a shot!"}` to `POST /api/matches/:id/chat` with Bearer authentication. The server trims the text and accepts one line of up to 280 Unicode code points in a JSON body of at most 2,048 bytes. Extra fields, blank messages and invalid text return 400. Oversized bodies return 413. Missing or invalid credentials return 401 and unknown matches return 404. A committed message returns 201. A moderation block returns 422. Each account gets five attempts per rolling ten seconds across the APIs, including blocked and failed reviews. A sixth returns 429 with `Retry-After` in seconds. Unavailable moderation, storage or rate limiting returns 503. If a send loses its response, check recent chat before resending.

Chat starts read-only. To enable paid moderation locally when authorized, set `CHAT_MODERATION_PROVIDER=groq` and supply `GROQ_API_KEY` privately in the ignored root `.env` before starting the APIs. `CHAT_MODERATION_MODEL` defaults to `openai/gpt-oss-20b`. Moderation shares the selected 20B model allowance with recaps and the Groq organization allowance with Ask. Only submitted text and the fixed review instructions go to Groq. See [verification](TESTING.md) for the optional provider check.

## Ask the Match

**Voice input** is optional. On a supported browser, open the connected match directly over HTTPS or localhost. Read the notice before choosing **Use microphone**. Your browser may send audio to its speech service. Speak one short question. **Stop** requests the final words and **Cancel** discards the attempt. Review or edit the text, then select **Ask question**. You can restore the previous draft before submitting. If voice is unavailable or permission is denied, type or use the suggestions.

Open **Ask**, choose an example or type a question, then press Enter. The live score continues while you wait. The answer stays labelled with the original game, innings, overs and sequence. Expand **See evidence** for the source and delivery references. A new submission supersedes a pending one. Switching views preserves the question on this page. No question is automatically resent.

For a clear ranking, ask who scored the most runs or took the most wickets. For a general question about the best batter or bowler, Ask states the metric it used or asks which one you mean. Tied leaders share the result. Caught dismissals identify the batter and bowler. Individual catchers are unavailable.

Guests can send `{"question":"Who is the top scorer?"}` to `POST /api/matches/demo/ask`. Use one line of up to 200 characters and a JSON body of at most 2,048 bytes. A 200 response includes `answer`, `status`, `matchId`, `gameId`, `innings`, `overs`, `asOfSeq` and compact `evidence`. Status distinguishes an answer, no matching event, missing data, clarification and refusal. Invalid input returns 400, an invalid supplied Bearer credential 401, an unknown match 404 and a sixth attempt per IP in a rolling minute 429 with `Retry-After`. In the continuous profile, signed-in fans instead have a five-attempt window per user and share a 30-attempt ceiling per IP each minute. Both APIs share the limits. Disabled planning, unavailable dependencies, failed model validation or insufficient capacity return 503.

Try the current score, a batter's strike rate, the last three completed overs, a powerplay comparison or the last six. Use a roster name and specify the innings when needed. Only this game's recorded facts are available. Predictions, outside records, invented premises and unrecorded details are out of scope. Some English and Romanized Hindi phrasing can require rewording. See the [query rules](ARCHITECTURE.md#ask-the-match).

Local inference is optional. With separate authorization, set `ASK_PROVIDER=groq` and supply `GROQ_API_KEY` privately to the API processes. The default `ASK_MODEL` is `openai/gpt-oss-120b`. The 20B alternative is configurable. Only the question, team names and matching player names accompany the planning instructions. Leave personal details out of questions. Production inference stays disabled by default. Use [the isolated tests](TESTING.md#ask-the-match) without a key.

## Reconnect check

Connect to `ws://127.0.0.1:3000/ws?matchId=demo&since=<latestSeq>` using the snapshot cursor. Each JSON ball includes `type`, `seq` and the delivery score. New balls also include `after` with the next active players. The browser checks older replays against a fresh scorecard. The server sends a `ready` marker after replay. Resume from your last applied ball if disconnected. To check the running demo, use the following command.

```sh
node scripts/check-live.mjs http://127.0.0.1:3000
```

The check reads the demo score, receives two deliveries and disconnects for seven seconds. It checks that HTTP history reaches the last sequence observed before the request, compares delivery facts with the WebSocket replay and checks the next sequence. Commentary can change while a fan is away. For isolated local checks, start the [test services](TESTING.md) and run `npm.cmd run test:live` or `npm.cmd run test:ws50`. The latter checks 50 clients and a group reconnect across games.

For the two-process checks, run `npm.cmd run test:integration` with the test containers up. Run `npm.cmd run test:distributed` for 25 clients per API over 50 live deliveries, followed by cross-instance reconnects, a hub restart and a temporary Redis outage. These commands start their own isolated processes. The fault check replaces only its temporary Redis container.

## Ball commentary

The normal development commands keep inference off. Every ball has a factual score and a commentary status. A late `type: "commentary"` frame with the same `matchId` and `seq` updates one line, including in a paused feed. HTTP history contains the current text. A blank pending or unavailable line is incomplete. Only a `ball` advances the replay cursor.

Run `npm.cmd run commentary -- --status` after migration to see queue counts and the oldest incomplete timestamps without making provider calls. See [operations](OPERATIONS.md#commentary-worker) for worker settings and [testing](TESTING.md#one-authorized-commentary-check) for the separate one-call check. The worker is intentionally absent from default Compose and dev startup.

## Following the match

The feed numbers deliveries from 0.1 to 0.6 in the first over. A wide or no-ball and its replacement share a position. The score shows completed overs (1.0 after six legal balls). The strip keeps the completed over until the next delivery or a change of innings. Use **Predict** to see which over is open. The full scorecard keeps attempts and legal balls under **Delivery counts**. Economy is blank (—) until a bowler delivers a legal ball.

Scrolling away holds the feed while the score advances. Return to the top to follow play, or use **Show latest**. **Pause feed** holds the list until **Show latest** is selected. The demo chat room continues across games. Earlier posts retain their original game number.

## Innings recaps

Open **Scorecard** to read **Innings recaps**, or expand the same section on **Live**. Each completed innings retains its score and final delivery number. The model chooses the narrative focus and orders three distinct highlights. The server renders each claim from checked cricket facts with delivery references. Pending, delayed and unavailable labels indicate incomplete AI work. Open **Delivery evidence** for the final ball number and the ranges behind all three highlights. **Previous games** holds older recaps and page controls. The previous result stays visible after rollover.

`GET /api/matches/demo/summaries` returns up to eight innings, newest first. Pass `?before=<finalSeq>` for the previous page. A distinct `innings_summary` WebSocket event carries a completed or failed job. Refresh the page of recaps on reconnect. No read triggers inference.

Apply migrations through 0008. Generation stays off by default. See [worker controls](OPERATIONS.md#innings-recap-worker) and [controlled evaluations](TESTING.md#ai-evaluation).

## Shared inference limits

Run `npm run db:migrate` before using the APIs or the opt-in provider checks. Both API instances use the same PostgreSQL reservations as background inference. Use identical limits in each process. The strict Groq adapter accepts `openai/gpt-oss-20b` and `openai/gpt-oss-120b`. Check access, usage outside this application and current quotas before enabling either model. A denied reservation leaves chat read-only for that request.

The development profile stays restrictive. The continuous profile uses provider, model and feature ceilings plus a smaller recovery allowance. Commentary can use Workers AI Granite to select grounded wording for each ball. `npm.cmd run ai:status` reports both queues, unknown token usage and cooldowns without calling a provider. See [cost assumptions and paired evaluation](TESTING.md#paired-commentary-evaluation).

### Selected AI routes

The owner completed a [paired comparison](TESTING.md#owner-comparison-and-selected-routes) and [120-delivery Granite run](TESTING.md#owner-run-granite-endurance). The [opt-in profile](ops/ai-profile.example) uses Granite to select a delivery-specific line from verified choices, Groq 120B for questions and Groq 20B for moderation and innings recaps. The Groq free limits fall short of the [planned workload](OPERATIONS.md#capacity-and-spending-gates). Production inference stays off by default. Only mock runs belong in routine verification.

## AI usage

Codex implemented browser dictation and tested the consent, editing and submission flow with simulated speech events. Real microphone and speech-service behavior remain unverified.

Codex implemented ranking checks, question labels, feed and scorecard corrections, recap navigation and browser regressions. Synthetic scorecards exposed ambiguous ranking language. The answers state the metric and decline individual fielding claims because the delivery record omits catchers.

Codex reproduced and corrected team selection in Ask, the first local migration and prediction lock contention. The [regression results](TESTING.md#team-questions-first-migration-and-prediction-contention) compare both innings with recorded deliveries and keep failed contention runs alongside the results after the change.

Codex implemented the offline shell, scorecard storage, reconnect handling and browser fixtures. The tests compare saved player figures with the local match record and inspect both browser stores for synthetic private data. No live model calls were used for this work.

Codex reproduced a [shared-model incident](TESTING.md#groq-incident-and-local-repair), narrowed Groq error handling, added a second check for explicit personal abuse, and implemented compact editorial choices and one-time recap recovery. Codex added mocked Ask regressions for both a provider rejection and an invalid operation in a successful response.

Codex implemented the external read-only observer and helped activate and verify the deployed release. A clock check found over six seconds of skew between the client and host. The observer brackets host time for each receipt and keeps replay out of live latency. Public checks also exposed two failed recaps and inconsistent moderation of fictional insults. The deployed validation rules and model routes were left intact.

Codex recorded the owner's Granite endurance results, reproduced an em dash decoding error in PowerShell and fixed report capture. Mocked tests checked a late selection through storage and replay, browser rendering and full-day reservation accounting. The model chooses between server-written lines. Six tokens was the average size of the JSON choice in the owner run.

Codex implemented the warm simulator standby, PostgreSQL accounting and queue recovery, compact commentary selection, opt-in runtime configuration, bounded evaluation and local routing checks. Comparing post-prefill startup with steady play showed that worker startup time was consuming the first deadline. Synthetic selection tests check grounding. The owner tested both real routes on ten deliveries. Independent language review and sustained provider capacity remain open.

ChatGPT and Gemini helped compare replay designs and review how extras affect strike. ChatGPT helped draft the reconnect check. One suggestion was to remove old deliveries at the end of each game. That would break replay for someone who disconnected before the last ball, so the design keeps the match history and assigns a new game ID on each loop.

Codex implemented the workspace, storage, authentication, mobile scoreboard, cricket engine, simulator, APIs, WebSockets, Redis publisher, prediction and leaderboard views, moderated chat, tests and CI. Codex checked strike rotation against a hand-scored over and compared resumed play with uninterrupted scoring. Tests for corrupted cached scores led to checking immutable facts against PostgreSQL. Prediction races use actual PostgreSQL lock waiters to verify both possible orderings.

Codex traced delivery delays during prediction bursts and reproduced a stale leaderboard response that could erase an accepted pick. The regression test holds the response until after confirmation and checks that the pick stays locked. Chat tests use injected decisions and delayed responses. Broader Groq classification accuracy still needs verification.

Codex implemented the production images, proxy, configuration validation, disabled-chat state and local rehearsal. Reviewing the readiness probe exposed a risk of losing guest routing during Redis outages. The proxy uses process health and the tests check dependency failures separately.

Codex extended the moderation transport and added a shared reservation ledger. Isolated tests use synthetic responses to check redaction, cooldowns and concurrent reservations across database pools.

Codex implemented commentary, recovery, feed updates and the fake-provider tests. Restricting the model to combinations of verified clauses limits stylistic variety and makes unsupported claims rejectable. The application never substitutes a generated-looking line on failure. Broader samples and cost measurements are still needed.

Codex implemented the Ask planner, server calculations, mobile view and verification fixtures. A small daily share exposed a reservation problem. Ask now has explicit minute limits and tests for insufficient daily budgets. Fixture results cannot establish live planning accuracy.

Codex implemented recap ownership, scoring checks, structured generation, live updates, mobile views and AI evaluation fixtures. Load testing exposed an overly broad database projection. A scoreless chase needed another verified observation. Tests now exercise both. The owner separately ran [one real Groq check for each feature](TESTING.md#owner-run-groq-checks) on synthetic fixtures. These isolated successes leave broader quality and throughput open.

Codex implemented the five match views and shared scoring calculation. Comparing the mobile screens showed that the newest ball was below the fold. The match header now shows the recorded outcome immediately. A 270-delivery fixture compares the detailed cards against server snapshots across innings and game changes.
