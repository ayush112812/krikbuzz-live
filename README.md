# Krikbuzz Live

Krikbuzz Live is a mobile cricket match centre for following a simulated T20 game. If the connection drops, the open page keeps the score and catches up from the last delivery, even across games.

## Project status

The local simulator plays continuous T20 games. Guests can follow a live scorecard and ball-by-ball feed without signing in. The full delivery history is available over HTTP. Prediction submission, chat, AI features, offline reload and the hosted demo are pending.

## Run locally

Use Node.js 24, npm 11 and Docker Compose v2 with Linux containers. Run these commands from the project root in PowerShell.

```powershell
npm.cmd ci
docker compose up -d --wait
npm.cmd run db:migrate
npm.cmd run db:seed
npm.cmd run dev
```

The seed creates `demo` and its first game once. Rerunning it preserves existing state. Open [the match](http://127.0.0.1:5173). **Pause feed** holds the list while the score keeps updating. **Show latest** returns to the newest ball. Open **Account** to sign up, log in or check **Server diagnostics**. Logging out, reloading the page or reaching the 30-minute expiry clears the browser session. [Health](http://127.0.0.1:3000/api/health) checks the API. [Readiness](http://127.0.0.1:3000/api/ready) also checks PostgreSQL and Redis.

Local defaults work without a configuration file or cloud keys. See [.env.example](.env.example) for optional settings and reserved provider fields. The example passwords are for local development only. Set `DB_PASSWORD` before the first database start if overriding it. PostgreSQL retains its roles on the named volume.

`npm.cmd run dev` starts the client, API and a separate simulator. The simulator targets one delivery every 2.5 seconds even with no browsers open. Use `npm.cmd run simulator` to run just the writer after migration and seeding. `npm.cmd run simulator:status` reports the latest committed sequence and delivery time, and exits nonzero if the demo is missing or stalled.

Stop the local processes with Ctrl+C. Restarting resumes from the last commit without filling in missed time. Run `docker compose --profile test stop` to stop the containers and retain their data. See [testing](TESTING.md) and [architecture](ARCHITECTURE.md).

## Accounts

`POST /api/auth/signup` takes `email`, `name` and an 8–256 character `password`. `POST /api/auth/login` takes `email` and `password`. Both return a token and a public user profile. Public signup always creates a fan.

For a controlled local account, set `ACCOUNT_EMAIL`, `ACCOUNT_NAME` and `ACCOUNT_PASSWORD` privately in the ignored root `.env`. Run `npm.cmd run account:create -- admin` or `npm.cmd run account:create -- fan`, then remove those three values. The command never updates an existing account. There is no public admin signup.

By default, restarting the local API invalidates tokens. To keep sessions valid across restarts, supply a private, randomly generated `JWT_SECRET` of at least 32 characters. Production mode requires it.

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

## Reconnect check

Connect to `ws://127.0.0.1:3000/ws?matchId=demo&since=<latestSeq>` using the snapshot cursor. Each JSON ball includes `type`, `seq`, the delivery score and the active players for the next ball. The server sends a `ready` marker after replay. Resume from your last applied ball if disconnected. To check the running demo, use the following command.

```sh
node scripts/check-live.mjs http://127.0.0.1:3000
```

The check reads the demo score, receives two deliveries and disconnects for seven seconds. It checks that HTTP history reaches the last sequence observed before the request, compares delivery facts with the WebSocket replay and checks the next sequence. Commentary can change while a fan is away. For isolated local checks, start the [test services](TESTING.md) and run `npm.cmd run test:live` or `npm.cmd run test:ws50`. The latter checks 50 clients and a group reconnect across games.

## AI usage

ChatGPT and Gemini helped compare replay designs and review how extras affect strike. ChatGPT helped draft the reconnect check. One suggestion was to remove old deliveries at the end of each game. That would break replay for someone who disconnected before the last ball, so the design keeps the match history and assigns a new game ID on each loop.

Codex implemented the workspace, storage, authentication, mobile scoreboard, reconnect handling, account and status views, scoring engine, generator, simulator, match APIs, WebSocket transport, tests and CI. Codex checked strike rotation against a hand-scored over, tested rollback after sequence allocation and compared resumed play with uninterrupted scoring. A row lock alone would let two workers play successive balls on the same tick, so both check the deadline under that lock. A paused HTTP replay verified that a new commit waits for the next read. Pausing a WebSocket replay while two deliveries committed verified that both arrived in order before live mode. A browser test caught duplicate snapshot requests during React Strict Mode startup. Codex deferred the initial fetch until the active mount was known.
