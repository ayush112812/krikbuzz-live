# Krikbuzz Live

Krikbuzz Live is a mobile cricket match centre for following a simulated T20 game. A returning fan should be able to pick up at the last delivery they saw, including when the game ended while they were offline.

## Project status

The local simulator plays continuous T20 games and saves each delivery in PostgreSQL. The mobile client supports signup, login, guest access and server health checks. The live match screen, prediction submission and hosted demo are pending. AI is disabled.

## Run locally

Use Node.js 24, npm 11 and Docker Compose v2 with Linux containers. Run these commands from the project root in PowerShell.

```powershell
npm.cmd ci
docker compose up -d --wait
npm.cmd run db:migrate
npm.cmd run db:seed
npm.cmd run dev
```

The seed creates `demo` and its first game once. Rerunning it preserves existing state. Open [the client](http://127.0.0.1:5173) and choose **Sign up**. Logging out, reloading the page or reaching the 30-minute expiry clears the browser session. [Health](http://127.0.0.1:3000/api/health) checks the API. [Readiness](http://127.0.0.1:3000/api/ready) also checks PostgreSQL and Redis.

Local defaults work without a configuration file or cloud keys. See [.env.example](.env.example) for optional settings. The example passwords are for local development only. Set `DB_PASSWORD` before the first database start if overriding it. PostgreSQL retains its roles on the named volume.

`npm.cmd run dev` starts the client, API and a separate simulator. The simulator targets one delivery every 2.5 seconds even with no browsers open. Use `npm.cmd run simulator` to run just the writer after migration and seeding. `npm.cmd run simulator:status` reports the latest committed sequence and delivery time, and exits nonzero if the demo is missing or stalled.

Stop the local processes with Ctrl+C. Restarting resumes from the last commit without filling in missed time. Run `docker compose --profile test stop` to stop the containers and retain their data. See [testing](TESTING.md) and [architecture](ARCHITECTURE.md).

## Accounts

`POST /api/auth/signup` takes `email`, `name` and an 8–256 character `password`. `POST /api/auth/login` takes `email` and `password`. Both return a token and a public user profile. Public signup always creates a fan.

For a controlled local account, set `ACCOUNT_EMAIL`, `ACCOUNT_NAME` and `ACCOUNT_PASSWORD` privately in the ignored root `.env`. Run `npm.cmd run account:create -- admin` or `npm.cmd run account:create -- fan`, then remove those three values. The command never updates an existing account. There is no public admin signup or simulation route.

By default, restarting the local API invalidates tokens. To keep sessions valid across restarts, supply a private, randomly generated `JWT_SECRET` of at least 32 characters. Production mode requires it.

## Check a running match service

This check needs a compatible match service you control. Match endpoints are pending.

```sh
node scripts/check-live.mjs http://127.0.0.1:3000
```

The check reads the demo score, receives two deliveries and disconnects for seven seconds. It checks that HTTP history reaches the last sequence observed before the request, compares delivery facts with the WebSocket replay and checks the next sequence. Commentary can change while a fan is away. It covers one client. Fan-out latency needs a separate load test.

## AI usage

ChatGPT and Gemini helped compare replay designs and review how extras affect strike. ChatGPT helped draft the reconnect check. One suggestion was to remove old deliveries at the end of each game. That would break replay for someone who disconnected before the last ball, so the design keeps the match history and assigns a new game ID on each loop.

Codex implemented the workspace, storage, authentication, mobile account and status views, scoring engine, generator, simulator, tests and CI. A no-ball single shows why using total runs for strike rotation fails. Codex checked completed runs against a hand-scored over. For persistence, Codex tested a failed insert after sequence allocation and compared resumed play with uninterrupted scoring. A row lock alone would let two workers play successive balls on the same tick, so both check the deadline under that lock.
