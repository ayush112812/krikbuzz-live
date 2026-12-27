# Krikbuzz Live

[Open the live match](https://krikbuzz.in) · [Health](https://krikbuzz.in/api/health) · [Verification](TESTING.md#public-release-on-27-december-2026)

`demo` is a looping simulated T20 match. A new game starts after each chase. The delivery counter keeps increasing, so a fan who loses signal can catch up even across the final ball.

## Try it as a guest

1. **Live** shows the score, legal overs, run rate and latest ball. Scroll back to freeze the feed while the score advances. Return to the top or select **Show latest**. The sixth legal ball has label `0.6` in over one and completes `1.0` overs.
2. **Scorecard** shows batting, dismissals, extras and bowling for each available innings. Open **Previous games** under innings recaps to compare results. Select the magnifier beside a highlight to focus its claim and exact IDs in **Delivery evidence**. A range covers the deliveries reviewed and can include balls faced by other batters.
3. **Predict** shows the open over and live standings. Sign in before choosing a bucket. Even a first wide locks that over.
4. **Chat** shows recent match messages. Posting requires a signed-in account and an available moderator.
5. **Ask** accepts a typed question such as “Who is the top scorer?” Check the answer's game and sequence against the scorecard. Provider availability and usage limits apply even to guests.

**Ask by delivery.** Give the innings and feed position or use a `#` prefix for an exact sequence in the current game. The [API update](TESTING.md#api-update-at-116f0a8) lists repeated attempts in order and asks which innings when needed. Position `15.6` can include a wide and a legal ball. Completed over `16.0` selects only the legal ball. Both APIs moved to `116f0a8` on 27 December 2026 with the existing `65c00a8` PWA. The delivery answers were verified with a controlled planner.

**Offline demo.** Use a normal browser profile and visit online during a chase. Wait for **Scorecard available offline**, note the target and both scores, then close the tab. Disconnect, reopen the same address and reload. Compare both innings and the saved time. Reconnect after an over and watch the match return to Live. The last completed save can trail the screen. The app never queues offline submissions.

For an upgrade, revisit online, close all tabs and installed windows for this site, leave the browser running briefly, then reopen online before repeating the offline check. Immediate shutdown delayed activation in testing. Keep the same profile and leave site data and unrelated caches intact. Private browsing or storage eviction can remove offline access.

**Optional voice.** Open the connected app directly over HTTPS or localhost. On a supported browser, read the notice before choosing **Use microphone**. The browser may send audio to its own speech service. Speak one question, select **Stop**, then review or edit the draft. **Cancel** discards the attempt. Only **Ask question** submits the text. If speech is missing or permission is denied, type or select a suggestion. Real microphone and physical Android checks remain open.

## Run locally

Start in the cloned `krikbuzz-live` directory containing `package.json` and `compose.yaml`. Use Node.js 24, npm 11 and Docker Compose v2 with Linux containers and `up --wait` support. Tested with Node 24.24.0 and npm 11.21.3. Use free loopback ports 15432, 6379, 3000 and 5173. The commands below are for PowerShell in a **fresh clone**. On macOS or Linux use `cp .env.example .env` and `npm` in place of `npm.cmd`.

```powershell
Copy-Item .env.example .env
npm.cmd ci
docker compose -p krikbuzz-eval up -d --wait postgres redis
npm.cmd run db:migrate
npm.cmd run db:seed
npm.cmd run build
```

This creates project-specific volumes for PostgreSQL 17.9 and Redis 7.4.8. Choose an unused project name and keep it consistent. The local URLs are fixed. If a port is occupied, use a separate environment. Keep existing settings and volumes untouched. The [example](.env.example) has disposable development defaults. No provider key is needed. `db:migrate` builds the shared workspace first and can run twice. Seeding initializes the demo without resetting an existing game.

For a local admin check, follow [Test access](#test-access) to create the admin **before** starting the server. Then launch the app from the same directory.

```powershell
npm.cmd run dev
```

Open [the development app](http://127.0.0.1:5173/) while `dev` runs Vite, the API, simulator and publisher. In a second terminal at the same root, check [readiness](http://127.0.0.1:3000/api/ready), health and one client's replay.

```powershell
$health = Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3000/api/health
$health.StatusCode
$health.Content
node scripts/check-live.mjs http://127.0.0.1:3000
```

Expect HTTP 200 and exactly `{"status":"ok"}`. The local **Connection details** control checks the HTTP API on demand. Watch the match status for live delivery and catch-up. The replay check compares missed WebSocket deliveries against HTTP history and waits for the next ball. To try two hubs, stop `dev` and run `npm.cmd run dev:distributed` with port 3001 also free. Both hubs share storage, a namespace and a temporary signing key. Vite routes to the first.

**Keyless behavior.** Scores, replay, authentication, picks and standings work. Chat history is readable but posting is disabled. The feed shows factual deliveries with pending commentary. Recaps can remain pending or delayed. Ask can clarify or refuse some inputs locally. A question requiring the planner returns HTTP 503 with `ASK_DISABLED`. No generation workers start with `dev`. The Bedrock, `GROQ_MODEL` and Whisper placeholders in the example do not select runtime providers. Voice uses browser recognition.

Development skips the service worker. For the offline demo leave the API running. In another terminal, start the build prepared above with `npx.cmd vite preview client --port 4173` and open [the built client](http://127.0.0.1:4173/). Stop `dev` before rebuilding or running account creation, then restart it. Both commands rebuild the shared workspace and can interrupt the watched API. Stop local processes with Ctrl+C and use `docker compose -p krikbuzz-eval stop postgres redis` to retain the data.

## Test access

The public guest path was checked in a fresh browser. Use **Account → Sign up** with your own test email, display name and an 8–256 character password to create a fan. Log out and log in with the same email and password. Try a pick for the displayed open over and check your points after settlement. The [26 December public check](TESTING.md#public-functional-checks) verified fan signup (201), login (200), denial of simulation (403) and one settled prediction. The `32f958a` guest check opened the account dialogs without creating a user or submitting a pick. No shared login or public admin credential is provided.

To verify both APIs **without a public login**, use a fresh clone with the dependencies above installed. Choose an unused Compose project name and free loopback ports 15433 and 56379. The test creates disposable accounts, tries to request an admin role at signup and verifies the server returns a fan. It checks the exact health body and expects simulation responses of 401 for a guest, 403 for the fan and 200 for an admin outside cooldown on each API.

```powershell
docker compose -p krikbuzz-roles --profile test up -d --wait postgres-test redis-test
npm.cmd run build:shared
node node_modules/vitest/vitest.mjs run tests/integration/distributed.test.ts -t "enforces simulation roles"
docker compose -p krikbuzz-roles --profile test stop postgres-test redis-test
```

For a **manual local** role check, after seeding and before launching `dev`, create a separate admin using a fresh address and a unique local password. Set `ACCOUNT_EMAIL`, `ACCOUNT_NAME` and `ACCOUNT_PASSWORD` in the ignored root `.env` for this command only.

```powershell
npm.cmd run account:create -- admin
```

Remove the three values afterward. Start the app and create a separate fan in the local UI. The CLI also accepts `-- fan` and refuses to change an existing account. Use a local API client to log in separately as each user. Keep the returned `token` private. Send an empty `POST /api/matches/demo/simulate` to the local API with each session. Expect 401 without authentication, 403 for the fan and a new `seq` for the admin. Send the admin request about halfway between automatic deliveries. Any delivery in the preceding second causes a 429 response. Public signup always creates a fan. The server verifies the signed token and reloads the user's role. The Account view shows the server-confirmed role. The browser keeps the session in memory for up to 30 minutes. Switching match views or briefly going offline preserves it. Reloading returns you to guest mode. Log back in to see your picks and points for the same game. Restarting the default local API invalidates its tokens.

## Interface

Use `demo` for `:id`. Send JSON for requests with fields. For protected calls set `Authorization: Bearer <token>` using a signup or login response.

| Method and path                          | Request / access              | Result                                                                |
| ---------------------------------------- | ----------------------------- | --------------------------------------------------------------------- |
| `GET /api/health`                        | Guest                         | `{"status":"ok"}`                                                     |
| `POST /api/auth/signup`                  | `email,password,name`         | 201, `token,user`                                                     |
| `POST /api/auth/login`                   | `email,password`              | `token,user`                                                          |
| `GET /api/matches`                       | Guest                         | `matches` with `latestSeq`, scorecard and `predictionWindow`          |
| `GET /api/matches/:id/balls?since=<seq>` | Guest                         | `balls` with every subsequent delivery through the captured watermark |
| `POST /api/matches/:id/predictions`      | Bearer, `innings,over,bucket` | 201, saved pick. Closed or duplicate picks return 409                 |
| `GET /api/matches/:id/leaderboard`       | Guest, optional Bearer        | `leaderboard,gameId,through` and optional personal `predictions`      |
| `POST /api/matches/:id/chat`             | Bearer, `text`                | 201, accepted message. Blocked abuse returns 422                      |
| `POST /api/matches/:id/ask`              | Guest or Bearer, `question`   | Top-level `answer` string with `status,gameId,asOfSeq,evidence`       |
| `POST /api/matches/:id/simulate`         | Admin Bearer, empty request   | `seq` of one committed delivery                                       |

Connect to `/ws?matchId=<id>&since=<seq>` with the last **applied** sequence. A fresh visitor starts at the snapshot's `latestSeq`. Each delivery has `"type":"ball"` and an increasing integer `seq`. Missed deliveries arrive in order before `ready` and live play. Commentary, recaps, chat and leaderboard events never advance the ball cursor.

Use the returned prediction window. The original three fields suffice. Optional `X-Game-Id` guards against rollover. Buckets are `0-5`, `6-10` and `11+` runs including extras. Additional guest reads include `GET /api/matches/:id/chat` and `GET /api/matches/:id/summaries`.

## Feature status

| Area                 | Implementation and evidence                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| M1 · Accounts        | Fan signup, login and server-enforced admin simulation. Local role checks                                               |
| M2 · Score           | Persistent deliveries, legal overs, two innings and a looping 2.5-second simulator                                      |
| M3 · Realtime        | Ordered replay. One public 50-client run at `32f958a` bounded every live receipt below one second                       |
| M4 · Predictions     | One pick per fan per over. Exact, adjacent and other buckets earn 10, 3 and 0 points. Live standings                    |
| M5 · Chat            | Five attempts per user per ten seconds across hubs. Moderation precedes acceptance. Classification can err              |
| M6 · AI              | 362 commentary lines checked at `32f958a`. Dot-ball ranking and delivery fixes tested with controlled planners          |
| M7 · Interface       | Responsive views, keyboard focus, loading, empty, failure and reconnect states. Desktop browser and mobile-width checks |
| G1 · Two hubs        | Redis notifications and PostgreSQL recovery. Exact public load split unknown                                            |
| G2 · Recaps          | Two ready and one failed during the API update. Final scores remain available                                           |
| Offline PWA          | Public fresh install and existing-profile upgrade verified in Edge                                                      |
| Voice                | Optional editable draft. Automated tests use simulated recognition                                                      |
| Wicket notifications | Not implemented                                                                                                         |

The review window runs through 31 January 2027. Provider errors, spending controls or service interruptions can limit AI availability. See [design and scaling](ARCHITECTURE.md), [test evidence](TESTING.md) and [operations](OPERATIONS.md).

## AI usage log

ChatGPT and Gemini helped compare replay designs and review strike rotation. Codex assisted with planning, implementation, code review, documentation, regression tests and release verification. The original AI usage log (`3ad07b9`) records a rejected suggestion to discard earlier games because it would strand reconnecting fans. Keeping one match cursor across games let ten clients recover all 60 missing receipts across a game rollover in the public trial.

Codex reproduced a missing wide in Ask, implemented the API correction and checked the answers against the unchanged feed and evidence view using a controlled planner.

At runtime Cloudflare Granite selects grounded commentary. Groq GPT-OSS 20B moderates chat and selects recap highlights. GPT-OSS 120B proposes Ask operations. Server code computes and checks the statistics. These services are separate from development assistance.
