# Verification

## Public release on 27 December 2026

[Live match](https://krikbuzz.in) · [Local setup](README.md#run-locally) · [Replay design](ARCHITECTURE.md#joining-live-traffic)

### API update at 116f0a8

API A and then API B moved to `116f0a8`. Caddy/PWA stayed at `65c00a8` with all eight response hashes unchanged. The recap worker stayed at `2bfdd20`. Both simulators, the publisher and commentary stayed at `d2815ed`. The eight unaffected services retained their identities and start times. Direct health, readiness, replay and the next live delivery passed on each API. Public HTTPS and WebSocket checks passed after each switch.

A fresh guest applied all 35 deliveries from 33,736 through 33,770 in order. Frames and applied state matched HTTP history through watermark 33,768 and two further deliveries. During B's switch Caddy recorded one WebSocket 502 as the first reconnect failed. The guest reached ready again after 1.315 seconds with no missed delivery to replay. The guest edited an Ask draft without submitting it. The [delivery answers](#local-delivery-lookup) used a controlled planner locally. Real-provider delivery planning and `dotsFaced` selection remain unverified.

Sixteen samples over 15 minutes showed ten healthy services and zero publication backlog across the rollover into Game 142. The 410 deliveries from 33,735 through 34,144 were consecutive. The maximum persisted gap was 2,506 ms. This was a release observation, separate from the earlier 50-client trial. All 410 commentary lines were ready at the final check despite one timeout. Their wording was not independently checked. Game 141 innings one and Game 142 innings one had ready recaps. The Game 141 innings two recap failed after three invalid results. The game closed at #33,900.

### Earlier release at 65c00a8

Both APIs and the Caddy/PWA image advanced to `65c00a8`. The recap worker stayed at `2bfdd20`. Both simulators, the publisher and commentary stayed at `d2815ed`. PostgreSQL and Redis remained in place.

**Release verification at `65c00a8`.** An incomplete offline cache required a clean locked install from the trusted registry. Both migration runs, seed, build, formatting, lint and type checks passed. The 671 tests passed without skips across unit and contract (405), integration (169), browser (84) and built PWA (13).

**Public guest checks.** The deployed recap evidence controls and both innings labels worked. The shell upgraded and the scorecard recovered offline. In Game 129 the guest resumed from 30,969 and applied all 16 missed attempts from 30,970 through 30,985 in order. Fourteen were legal. Replay ended at 3.4 overs. The recovered 34/1 at 3.5 included the first subsequent live delivery, 30,986.

**Limits of that window.** Four newly completed innings had ready recaps. Earlier failures, including Game 106, and older recaps held out of processing remained. Commentary readiness alone does not establish factual accuracy. An earlier moderation check accepted one of two test insults. Real-provider selection of `dotsFaced`, hardware speech recognition and physical Android behavior remain unconfirmed. Reloading signs the fan out. Signing in again recovers the same game's saved picks and points.

## Earlier public checks at `32f958a`

The following load, browser and content observations belong to the earlier API and Caddy/PWA release. The `65c00a8` checks did not repeat the load trial.

### One external 50-client run

The external Node observer used [the tracked harness](tests/production/observe.mjs) over HTTPS/WSS, with a separate host clock sampler. Its entry point is `observe(origin, readClock)`. The clock adapter requires operator access and is not part of a local test command. All 50 clients were ready at 25,595. The independent HTTP history included the final measured delivery, 25,761. The first row below is a subset of the second.

| Measurement                             |  Observations | Median ms | p95 ms | p99 ms | Max ms |
| --------------------------------------- | ------------: | --------: | -----: | -----: | -----: |
| Steady live upper bounds, 25,596–25,752 | 7,850 / 7,850 |     40.95 |  50.33 |  55.45 |  79.72 |
| All live upper bounds through 25,761    | 8,240 / 8,240 |     41.18 |  51.14 |  63.06 |  79.72 |
| Gaps between persisted creation times   |           165 |     2,500 |  2,502 |  2,505 |  2,505 |
| Reconnect to ready                      |            10 |    178.86 | 212.07 | 212.07 | 212.07 |

A receipt starts at server creation time before commit and ends at the client message callback. The upper bound includes clock uncertainty. The observer bracketed host time with 105 samples, accounting for rounding and drift. It found no client errors, unexpected closes, missing, duplicate, inverted, mismatched, invalid, late or uncertain receipts. Both hubs were reachable. The exact socket split was unproven. This result covers one network path and workload.

Ten clients disconnected at 25,752 for 15.175 seconds. Game 107 ended at 25,754. All ten replayed 25,753–25,758 in order before crossing back into live traffic. The other 40 remained connected. The 60/60 replay receipts bring the total to 8,300/8,300 and are excluded from live latency.

**Deployment interruptions were measured separately.** A continuous guest reconciled all 43 deliveries after 25,519 through 25,562. Reconnect took 397 ms at A, 1,270 ms at B and 1,009 ms at Caddy. One attempt at B closed before readiness. No ball fell inside those interruptions. The maximum persisted gap was 2,503 ms. Seventeen minute samples spanning cutover showed all ten services healthy and no publication backlog.

### Browser and offline checks

- Fresh incognito Edge opened the guest app and verified the active worker and six cached assets. All five views worked at 360 and 1,366 pixels. Account focus returned after dismissal. The feed froze on scroll, resumed at the top and caught up after explicit pause. A sixth delivery displayed `2.6` with `3.0` overs complete. A no-ball showed `10.3` with the score still at `10.2` overs. The exact `0.6` / `1.0` case, first-wide lock, duplicate picks and settlement are covered by local tests.
- A fresh persistent profile saved game 108 at 25,906 with 184/8 and 38/1 chasing 185. Both full cards, stale time and disabled writes survived closing the tab, reopening offline, reload and a browser restart. After 33.132 seconds, received frames and applied state matched HTTP history for all 13 missed deliveries through 25,919, then live 25,920 at 62/1. Twelve were legal. No queued writes. The initial verifier expected zero economy before any legal ball. Correcting that expectation to the UI's em dash made the check match the undefined rate.
- An existing profile with the `1103566` shell initially reopened the old bundle after immediate shutdown. Closing controlled tabs and leaving the browser running briefly let the update activate. The saved card and unrelated storage survived. After another offline restart the upgraded app applied 200/200 missed deliveries from 25,589 through 25,788 and continued at 25,789. See [upgrade guidance](OPERATIONS.md#offline-shell-updates).
- The public guest could edit a typed Ask draft with recognition disabled. No public account, chat, pick, admin tick or paid Ask was submitted in this check. Real speech, a physical Android device and fresh provider validation of the repaired Ask path remain unverified.

### Generated content

All 362 settled lines for 25,559–25,920 matched the recorded delivery and allowed grounded wording. This includes ten illegal deliveries and 15 wickets. A current ball can still be processing at observation time. The performance run's 157 matching commentary events overlap this range.

Game 106 innings two ended at 25,528 with a failed recap after three invalid outcomes. The final score remained available. The unchanged worker then produced three distinct supported highlights for **each** of the next three innings, ending at 25,653, 25,754 and 25,876. Reconstructing the innings from 125, 101 and 122 deliveries verified the facts and source ranges. The summaries and highlights survived refresh. These observations do not establish a long-term failure rate.

Normal worker activity continued. The release checks initiated zero additional paid inference. Historical provider trials and cost projections below belong to their original workloads.

## Local mobile and account checks

Use the [test services](#local-verification) and Edge. Run `npm.cmd run test:e2e` and then `npm.cmd run test:pwa` separately because the browser fixtures share ports. Match examples below use synthetic data. See the [two-API role check](README.md#test-access) for the isolated command.

- **Overs.** Eight positions originally wrapped 7 + 1 at 360, 390 and 412 CSS pixels. The [layout checks](tests/e2e/mobile.spec.ts) verify one row at those widths and 1280, and two rows of four at 320. Ten attempts fit in two rows of five at 360. Extra checks use 125% text at 320 and 150% at 390. The eighth attempt leaves 104/4 at 12.0, with 15 runs still visible until the next wide. A five-run no-ball in game 118 leaves a free hit and counts towards the team total.
- **Recaps.** Two highlights from game 119 use #28426–#28550. A third uses #28519–#28550. Keyboard focus follows each claim even when ranges match. Game 120 has a wide and a single both labelled 19.6. The labels come from their delivery records. The earlier recap retains the exact IDs without borrowing these labels or requesting history.
- **Connection.** With the socket interrupted, HTTP returned 200. A manual retry resumed at #2 after the missed ball arrived. The app waited for the socket readiness message before showing Live. A built shell restored both scorecards offline at #136, replayed #137–#252 in order and received live #253. Offline writes stayed disabled. The storage check found no test credentials or private drafts in the saved score or shell cache.
- **Account.** Signup requesting an admin role still produced a fan. Both APIs returned 401, 403 and 200 for guest, fan and admin simulation respectively. A failed prediction request and temporary disconnection preserved login. A same-tab reload returned to guest mode without any 401. The original token still authenticated and signing in again recovered the settled pick and ten points. Explicit logout and timed expiry were checked separately.

The Windows check used Node 24 and an isolated source export with a separate copy of the installed packages checked against the lockfile. The unit and contract suite passed 405/405 and the browser suite passed 84/84. Vite logged a socket reset during the interrupted-feed test. A separate built-client check supplied the existing fielder refusal at game 112, #26846. It stayed pinned at 14.5 overs when the score reached 15.3. The browser checks cover simulated touch, keyboard focus and live-region text. Physical phones, spoken screen reader output and real provider responses remain unverified here.

## Local delivery lookup

Run `npm.cmd run test:ask` with the [isolated services](#local-verification). The [route regression](tests/integration/ask.test.ts) plays 93 legal deliveries, a wide, a six and two dots. At `65c00a8` the controlled planner's label lookup at `15.4` missed the wide at #94 and later returned only #95. The parser rejected `15.6` before planning.

| First innings request                      | Local result                                    | Evidence as sequence and completed overs |
| ------------------------------------------ | ----------------------------------------------- | ---------------------------------------- |
| `0.6`                                      | Two runs                                        | #6 at 1.0                                |
| `15.4` pinned at #94                       | Wide, even when the six arrived during planning | #94 at 15.3                              |
| `15.4` through #97                         | Wide, then six                                  | #94 at 15.3 and #95 at 15.4              |
| `15.5`                                     | Dot                                             | #96 at 15.5                              |
| `15.6` or `16.0`                           | Dot                                             | #97 at 16.0                              |
| `#94`                                      | Wide at position 15.4                           | #94 at 15.3                              |
| Score after 94 legal balls or `15.4` overs | Coast 123/8                                     | #1 through #95, sample #95 at 15.4       |

The [hand-counted cases](tests/unit/ask.test.ts) cover consecutive extras, a wide after the over, the final sixth ball, a chase won on an extra, repeated positions in different innings and conflicting plans. A local Edge check rendered the answers and expanded samples at 320 pixels with the unchanged PWA. All eight rebuilt routes and assets checked against the retained `65c00a8` digests matched, including the worker. No real planner or public service was used.

**Local candidate verification.** Windows used Node 24.24.0, a clean source export, installed dependencies checked against the lockfile, and disposable PostgreSQL and Redis on separate loopback ports. Formatting, lint, type checks and production build passed. The 679 distinct passes comprised `npm.cmd test` (408 unit and four contract), `npm.cmd run test:integration` (170), `npm.cmd run test:e2e` (20 Ask and simulated voice, then the other 64) and `npm.cmd run test:pwa` (13). No cases were skipped in those suites. The 229 focused Ask passes overlap. Vite logged socket resets during browser tests.

## Ask regressions included in `65c00a8`

### Dot-ball leaders

Run `npm.cmd run test:ask` with the [isolated services](#local-verification). A controlled `get_leaders` plan with `dotsFaced` for “Which batsman has faced the most dot balls in the first innings?” originally failed local validation with HTTP 503 and `X-Ask-Error: invalid-plan`. The provider schema also lacked this metric. This simulation cannot identify the cause of a past live error. In that regression run the same request reserved 3,697 units instead of 3,522 using the adapter's byte-based estimate and a 512-token output ceiling. The adapter reserves capacity before usage is known.

In the hand-counted fixture, a wide, a no-ball, a bye and a leg bye score team runs. Rao faces a dot at #5 and takes a single at #6. Das ties at #7 and leads with two on a scoreless catch at #8. After ten wickets Jain faces three dots at #18–20 in the chase. The separate database test holds the planner across #6. The request pinned at #5 keeps Das and Rao tied on one each (#2 and #5). Three fresh “played most dot ball” variants find Rao on two (#5 and #6). Sending `dots` as a leader metric still gives 503. The five attempts produce four successful ledger entries and one invalid entry, with no automatic retry.

### Standalone Ask messages

With the same services, run `npm.cmd run test:ask` and `npm.cmd run test:e2e -- tests/e2e/ask.spec.ts`. The controlled planner originally asked for more detail on an insult. The live region could echo an insult both during an edit and with the answer. The regression checks one card, an editable draft, an empty evidence list for the redirect and a fresh answer with evidence at #6 after an earlier answer at #5. It inspects the live region's text in Edge. Actual screen reader speech was not measured.

Four standalone redirects produce no planner calls or ledger records. A fifth attempt for “best bowler” uses one controlled call and asks about wickets or economy. Attempt six returns 429. Separate tests keep team losses, a duck question, mixed input and a provider failure on their normal paths. These results use synthetic data and do not establish live model behavior.

### Local verification of both changes

The Windows run used Node 24.24.0, Edge, disposable PostgreSQL and Redis services and a tracked export with the changed files copied in. Offline installation failed inside the workstation npm's `minipass-flush`. The run used a separate copy of the installed dependencies with versions checked against the lockfile. Local Ask runs saw a test timeout and a database timeout during schema cleanup. The unchanged dot-ball suite passed 202/202 on repeat. With both changes the focused suite passed 221/221 and `npm.cmd run test:integration` passed 168/168.

The initial inline redirect widened the inferred return type and failed type checking and build. A common refusal helper restored narrowing. The revised code passed formatting, lint, type checking, build and `npm.cmd test` (401 unit and four contract cases). The targeted rerun passed 192 Ask unit cases, 47 integration cases across Ask, capacity and inference, and eight Ask browser cases. These counts overlap. No live provider, real microphone or public service was exercised.

## Local release checks on 27 December 2026

| Revision and environment                      | Command or workload                                                    | Result                                                                                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `32f958a`, isolated Linux image, Node 24.24.0 | `npm test`                                                             | 369 passed, comprising the same 365 unit and four contract cases below                                                                |
| `32f958a`, Windows and Edge                   | `npm.cmd run test:ask`, `test:e2e`, `test:pwa` separately              | 181 focused Ask, 76 browser, 12 built PWA. Controlled model and simulated recognition                                                 |
| `544f6b1`, Windows, PostgreSQL and Redis      | `npm.cmd run test:integration` and `npm.cmd run test:mixed` separately | 164 integration passes after a timeout. Mixed maxima were 448.31 ms live, 2,517 ms persisted and 2,924.73 ms between acknowledgements |

Focused and repeated suites overlap. Do not sum these counts. The sections below preserve the original failures, commands and workloads. Earlier release and provider observations are historical. Each limitation applies to the run where it appears.

### Local payload sample

On 27 December 2026, a keyless Linux run of `32f958a` used Node 24.24.0 with synthetic data in an isolated Docker network namespace. With `npm run dev` running, read `demo.latestSeq` from `GET /api/matches` and open one `/ws?matchId=demo&since=<latestSeq>` connection. For the next 12 consecutive live text frames of type `ball`, measure `Buffer.byteLength(data, 'utf8')` before parsing or reserializing. Compare their `createdAt` values with the HTTP history for the same sequences.

The sample totalled 19,166 bytes, mean 1,597.17, range 1,564–1,622. Eleven intervals spanned 27,500 ms. This is a small application-payload sample without frame or transport overhead. An initial temporary sampler omitted its HTTP path variable. The completed run includes the independent time comparison. See [capacity assumptions](ARCHITECTURE.md#what-changes-at-100000-fans).

### Rehearsing the evaluator setup

Use the [quick start](README.md#run-locally) and [role checks](README.md#test-access) on fresh storage. Run `npm run db:migrate` twice before seeding, as in [CI](.github/workflows/checks.yml). Check advancement and `node scripts/check-live.mjs http://127.0.0.1:3000`. Build with `npm run build` before starting `dev`. Run `npx vite preview client --port 4173` in another terminal and check the built shell and proxied health.

A local Windows workstation hosted the isolated Linux containers with Node 24.24.0, npm 11.21.3, PostgreSQL 17.9 and Redis 7.4.8. The first isolated run returned 429 on an authenticated admin tick inside the one-second writer cooldown. This is distinct from a fan's 403. Check success between ticks. The local rehearsal used the Linux npm cache offline, a fresh tracked export, disposable PostgreSQL and Redis volumes and an isolated loopback namespace because the default workstation PostgreSQL port was occupied. No host ports, existing accounts, provider secrets or external services were used.

With a timed admin request, guest, fan and admin simulation returned 401, 403 and 200. Signup, login, one pick, duplicate rejection, leaderboard and disabled-provider responses passed. The reconnect script matched history through 21 and continued at 22. Building during development rewrote the shared output. The watched API logged a restart and waited for graceful termination. Both Vite proxies then returned 500 for health with a refused API connection. The quick start now places shared-output builds, including optional admin creation, before server launch.

The clean rerun on the same application revision used a second fresh database and the revised order. Offline `npm ci`, two migrations, seed, build, `npm run account:create -- admin` and `npm run dev` passed. Health and readiness returned 200. The demo advanced 3 → 5. Login, the 401/403/200 role checks, pick acceptance and duplicate rejection, standings, read-only chat and disabled Ask passed. The reconnect script saw live 20–21, matched replay through 23 and continued at 24. Both Vite proxies returned the exact health body. Preview served the six integrity-checked assets with worker version prefix `7211d1234be7c752`. The documentation check did not repeat the load trial or invoke a model.

## Voice input for Ask

Local Windows verification used Node 24.24.0, Edge, disposable PostgreSQL and Redis services and a controlled Ask planner. Run the [local checks](#local-verification) with `PLAYWRIGHT_CHANNEL=msedge`. For focused coverage use `npm.cmd run test:e2e -- tests/e2e/voice.spec.ts` and `npm.cmd run test:ask`. Both browser recognition APIs are simulated. This local run did not assess real microphones, language coverage or public availability.

- The first voice run passed 11/12. The simulated match stalled during the second timeout case, disabling voice. Advancing play between timers and narrowing the double-tap target to an HTML button fixed the test and a type error. All 12 passed. At widths including 320 pixels, the score advanced from delivery 4 to 7 during dictation. Both recognition doubles sent zero requests before review and exactly one edited question on submission. The answer matched the scorecard at 7. Tests also covered refusal, typing, cancellation, denial, unavailable devices, stale results, disconnect and rollover.
- Formatting, lint, type checking and build passed, along with 181 focused Ask, 365 unit, four contract, 76 development browser and 12 production PWA tests. After hardening the fixture, 19 Ask and voice browser cases and all 12 PWA cases passed again. Vite logged WebSocket resets in both browser suites. The delivery path was unchanged, so the two-hub measurements below remain earlier evidence. The production test inspected saved data and request counts with a synthetic voice draft. Isolated HTTPS checks using the pinned Caddy image returned 200 for the home page, match and worker with no microphone policy blocking the app.
- A separate local upgrade used the eight verified path hashes from `1103566`. The first standalone runner lost a compiler helper when injecting its speech double and timed out waiting for listening. No microphone permission was granted. The fixture now masks native recognition before initialization and verifies the double before use. In the corrected run with browser permissions denied, the saved scorecard reopened and reloaded offline at 6, replayed 7–13 and followed 14–15 live. The new shell retained an unrelated cache and cached six public files. A simulated unsent transcript disappeared on offline reload, with no POST or inference calls.

## Rankings, delivery display and offline upgrades

These checks ran locally on Windows with Node 24.24.0, npm 11.21.3, PostgreSQL 17.9, Redis 7.4.8 and Edge. They used separate Compose volumes, remapped loopback ports and synthetic accounts. No live provider, production host or hosted CI was exercised. The installation and migration evidence below is from the earlier run. This change did not touch dependencies, setup, scoring, migrations or the saved record format.

**Same snapshot before and after.** The fixture served the built client against the local API with a controlled planner. In game 1 at delivery 25 (4.1 overs), the independent scorecard showed P. Das on 30 from 18 and no bowler wickets. The explicit scoring question already worked. With matching leader plans, “best batsman” and “top bowler” originally produced generic clarification. Now the former reports the same 30 from 18 by runs and the latter reports no wickets by bowlers. A forced provider failure previously returned HTTP 503 on “best fielder”. Both fielding and catch questions now explain the missing catcher data without admission to inference. A lone question mark previously reached the route and got HTTP 400 with zero calls. The client now rejects it too. The original cause of any live outage is unknown.

Run `npm.cmd run test:ask` with the local test services. The fixed-snapshot test compares both paraphrase pairs with the scorecard at delivery 90 (P. Das 58 from 48, G. Dev one wicket). A fresh request at 99 returns both S. Khan and G. Dev on one wicket. Five successful plans produced five accounting rows. The first focused pass exposed two rejections of explicit rate metrics and a TypeScript narrowing error. The corrected run passed 181/181. The unit and integration suites include the files in `test:ai`.

**Feed.** Delivery six originally displayed 1.0 and a blank second over. It now displays 0.6 and the six markers for four runs while the total remains at 1.0. Returning to the top originally left the list at 24 while the cursor had reached 25. Home now follows 25. Explicit pause still requires Show latest. The synthetic chase of 165 went from 7/0 at 0.5 to 8/0 at 1.0, leaving 157 from 114. The ninth-over case went from 76/2 to 80/2 with eight markers for ten runs. Unit tests cover both strips, replacement positions, a free hit, 19.6, a winning wide and the independent prediction window.

**Upgrade.** In a separate loopback run, the prior build matched all eight recorded public path hashes. A controlled tab saved delivery 6. After switching builds, the new worker waited until the old tab closed offline. Both offline launch and reload showed the same saved time, sequence and scorecard under the new UI. Reconnect requested cursor 6, replayed 7–13 once in order and followed 14 live. Only the six public assets were cached, the sole scorecard store was unchanged, and no draft was submitted. The first check assumed a literal space between the two flex items. After removing a stray separator, the check compared the rendered words across whitespace. The automated production suite separately tests a broken install, replacement assets and private data markers.

**Reproduction on the revised client and API (`ffa36f1`).** With the [local test services](#local-verification) available, run the following individually. The server suite uses serial files and keeps the internal prediction load.

```powershell
npm.cmd run format:check
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd run test:unit
npm.cmd run test:contract
npm.cmd run test:integration
npm.cmd run test:ledger
npm.cmd run test:live
npm.cmd run test:distributed
npm.cmd run test:combined -- --ask=normal
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd run test:e2e
npm.cmd run test:pwa
```

Formatting, lint, type checks and build passed, with 365 unit and four contract passes. Edge passed 64 development and 12 production PWA cases including keyboard, wheel, emulated touch, widths from 320 to 1,366 pixels, paging focus, delayed commentary and saved scorecards. Physical devices remain unverified.

The first integration run on the revised server passed 163/164. The disabled-provider guest and input test timed out at 5,035 ms during overlapping local checks. Cause unconfirmed. The unchanged isolated run passed 164/164 across 18 files, including that case in 1,140 ms. Prediction contention handled 7,268 submissions on the first run and 10,130 in isolation, accepting 78 and 79 respectively. Both runs had zero writer failures or retries. Maximum persisted gaps were 2,505 and 2,514 ms. The accounting check exercised 35,245 and 246,715 synthetic rows.

| Two hubs, 25 clients each, sequences 218–267 | Live receipts | Max live upper bound (ms) | Max acknowledgement gap (ms) | Max persisted gap (ms) |
| -------------------------------------------- | ------------: | ------------------------: | ---------------------------: | ---------------------: |
| Delivery stream                              | 2,500 / 2,500 |                     35.35 |                     2,543.77 |                  2,520 |
| Mixed traffic                                | 2,500 / 2,500 |                    448.31 |                     2,924.73 |                  2,517 |

Maxima round up. Neither run had missing, duplicate, out-of-order, invalid or one-second ball frames. The mixed peak included a 430.69 ms commit bracket at delivery 222. Its longest acknowledgement interval left only about 75 ms under three seconds. Recheck under deployment conditions. Nine controlled Ask requests succeeded and 450 predictions covered nine windows (350 scored, 100 pending). Of 294 chats, 281 were accepted with all 14,050 copies received. Nine blocks and four timeouts were intentional. Slow moderation pushed one chat broadcast to 1,598.40 ms from submission. The one-second measurement above covers live balls.

Single-client reconnect replayed deliveries 4–5 and continued live at 6. Two-hub recovery separately delivered 135 replay and 2,029 live receipts out of 2,164 expected, maximum live 163.41 ms. The deliberate Redis interruption logged connection failures, delivered all 30 expected receipts within 82.61 ms and drained the backlog.

## Team questions, first migration and prediction contention

Local runs on Windows used Node 24.24.0, cached npm 11.6.2, PostgreSQL 17.9 and Redis 7.4.8. The default workstation npm failed separately. Tests used isolated Compose projects, fresh volumes, loopback port remapping and synthetic accounts. All model responses were controlled locally. These measurements do not establish live model behaviour or deployed latency.

**Ask.** The same seeded game (game 1 through delivery 132) ran before and after the change via `POST /api/matches/demo/ask`. The planner selected a metric without choosing an innings. The HTTP delivery history and both scorecards agreed on five first-innings wides for five runs and five wickets, then zero wides and one wicket. All responses had HTTP 200 and status `answered`, including the wrong ones.

| Question                               | Before                        | After                                           |
| -------------------------------------- | ----------------------------- | ----------------------------------------------- |
| How many wides did Hills concede?      | Wides · 0 deliveries, 0 runs. | Wides conceded by Hills · 5 deliveries, 5 runs. |
| How many wides were conceded by Hills? | Wides · 5 deliveries, 5 runs. | Wides conceded by Hills · 5 deliveries, 5 runs. |
| How many wickets did Hills take?       | Hills have lost 1 wicket.     | Hills have taken 5 wickets.                     |
| How many wickets did Coast take?       | Coast have lost 5 wickets.    | Coast have taken 1 wicket.                      |

The old selector missed the active verb “concede” and treated team wickets as batting losses. `npm.cmd run test:ask` passed 162/162 after correcting a new player-format expectation and an intermediate subject check that misread “have been conceded”. Coverage includes reversed sides, a run-out, a two-run wide, an empty chase, inconsistent plans, enum failures, all three mobile suggestions and evidence pinned across rollover.

**First migration.** On a fresh install the shared export was missing when the local migrator imported the schema. This reproduced with working npm. Building the shared workspace inside `db:migrate` resolved `ERR_MODULE_NOT_FOUND`. The CI smoke check runs before other builds. The production migration still runs compiled JavaScript.

**Predictions.** A previous serial integration run passed 159/160. A database timeout required a writer retry with a 2,824 ms persisted gap. The unchanged focused rerun passed. For the following trials, run the command below three times serially with the test services up. Each trial uses six continuous submitters across two three-session pools, 60 fans and seven commits including settlement.

```powershell
node node_modules/vitest/vitest.mjs run --no-file-parallelism tests/integration/predictions.test.ts -t "makes progress through settlement"
```

| Trial    | Submissions | Accepted | Writer failures / retries | Longest acknowledgement gap (ms) | Longest persisted gap (ms) |
| -------- | ----------: | -------: | ------------------------: | -------------------------------: | -------------------------: |
| Before 1 |       2,615 |       78 |                     0 / 0 |                         2,551.13 |                      2,530 |
| Before 2 |       1,529 |       78 |                     4 / 4 |                         3,042.39 |                      3,048 |
| Before 3 |       1,201 |       78 |                     3 / 3 |                         3,160.45 |                      3,268 |
| After 1  |       9,299 |       78 |                     0 / 0 |                         2,866.78 |                      2,843 |
| After 2  |       8,892 |       78 |                     0 / 0 |                         2,523.27 |                      2,507 |
| After 3  |       8,272 |       77 |                     0 / 0 |                         2,844.89 |                      2,593 |

Both failures tripped `expect(failures).toBe(0)`. All seven errors were PostgreSQL lock timeouts (`55P03`). The simulator recovered each time. On successful attempts before the change, pool acquisition, lock query, commit acknowledgement and event-loop delay peaked at about 28, 207, 72 and 26 ms respectively. These timings cannot isolate disk latency. Repeated submissions for existing picks were joining the writer's match lock queue. A separate lock-holder test now verifies those repeats can be rejected without waiting. The writer timeout, retry policy, submission concurrency and scoring rules are unchanged. The test now also asserts the persisted intervals.

**Regression run on `bb6d73c`.** Run these checks one at a time with the [test services](#local-verification) available. The unit and integration directories include every file listed in `test:ai`. The integration command disables file parallelism.

```powershell
npm.cmd run test:integration
npm.cmd run lint
npm.cmd run format:check
npm.cmd run typecheck
npm.cmd run build
npm.cmd run test:unit
npm.cmd run test:contract
npm.cmd run test:cricket
npm.cmd run test:persistence
npm.cmd run test:contention
npm.cmd run test:ledger
npm.cmd run test:timing
npm.cmd run test:live
npm.cmd run test:distributed
npm.cmd run test:combined -- --ask=normal
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd run test:e2e
npm.cmd run test:pwa
```

All passed. The serial suite passed 162/162 across 18 files. The prediction trial handled 10,051 submissions with 77 accepted, zero writer failures or retries and maximum acknowledgement and persisted gaps of 2,521.56 and 2,504 ms. There were 345 unit and four contract passes. Edge passed 54 development and 12 production-build browser tests. Vite logged WebSocket resets at two development test boundaries. No browser assertion failed.

Cricket checks covered 240,136 deliveries. Five persisted games retained sequences 1–1,218. The separate forced-lock check induced one expected timeout, scored the eight-run over for ten points and crossed rollover at 250–251 with gaps of 2,735 and 2,264 ms. The ledger check used 35,245 and 246,715 synthetic rows. The timing check measured 30 uninterrupted acknowledgement intervals with a maximum of 2,509.11 ms. The single-client reconnect replayed 4–5 and continued live at 6.

| Two local hubs, sequences 218–267 | Live receipts | Max live upper bound (ms) | Max acknowledgement gap (ms) | Max persisted gap (ms) |
| --------------------------------- | ------------: | ------------------------: | ---------------------------: | ---------------------: |
| 25 clients per hub                | 2,500 / 2,500 |                    102.56 |                     2,549.01 |                  2,517 |
| Same split with mixed traffic     | 2,500 / 2,500 |                     45.31 |                     2,556.17 |                  2,523 |

Both runs compared each delivery with PostgreSQL, using the start of the commit bracket for the live upper bound. The table rounds maxima up. There were no missing, duplicate, out-of-order or invalid deliveries. Every live receipt took less than one second. The mixed run verified nine Ask replies, 450 picks across nine windows (350 scored, 100 pending) and 281 accepted chats with 14,050 receipts. Nine blocks and four moderation timeouts were deliberate.

Recovery separately accounted for all 2,164 receipts, including 135 replayed and 2,029 live (within 50.10 ms live). During the isolated Redis outage test all 30 expected receipts arrived within 25.77 ms and the backlog drained.

## Offline scorecard

On 27 December 2026 the local candidate `84347cc` ran on Windows, Node 24.24.0 and Edge with isolated PostgreSQL and Redis, seeded deliveries and fixture providers. Start the [test services](#local-verification), then run these checks separately.

```powershell
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd run test:pwa
npm.cmd run test:e2e
npm.cmd run test:production
```

`test:pwa` builds the real client and runs Playwright against loopback Vite preview using ports 4311 and 4312. All 12 cases passed. The initial comparison included the phone-only recap jump link on desktop and a pick was attempted before ranks loaded. The repeat compared the actual card contents and waited for an enabled choice. Inspection at 320 px also found the target hidden by the compact header. The test now requires a visible target.

- A guest paused the feed at 124. Before opening Scorecard, IndexedDB matched the server through 136. A new offline tab and an ordinary offline reload showed the same save time, Coast 158/5, Hills 9/1, target 159, both batting and bowling tables, dismissals and extras. Keyboard selection and document width passed at 320, 360, 390 and 1366 px. A persistent guest profile also reopened offline at 12 after restarting the browser.
- The socket requested 136, received 137–252 exactly once through game rollover and reached ready at 252. The card matched the server again at 253. A second fixture started at 5, repeated 7, disconnected during replay at 8 and withheld 10. The client rejected 11, resumed from 9 and matched both cards through 130. The legacy fixture held storage at 3 until reconciliation through 5.
- The future-cursor check used a controlled 4409 and an earlier snapshot. The saved sequence moved from 8 to 3 and a lagging tab could not restore 8. Other cases cover missing, incompatible or damaged data, blocked storage, quota failure, slow startup and unsupported workers.
- The browser inspected Cache Storage and IndexedDB after synthetic signup, prediction, chat, Ask and logout. Only the initial four POSTs occurred. Offline requests with authorization, non-GET methods, API and socket paths missed the shell. A new chunk returning HTML failed installation. The next valid worker waited for the old page to close, then retired the old shell while preserving an unrelated cache.

Local regressions passed 332 unit and contract cases (`npm.cmd test`), 240,136 generated deliveries (`test:cricket`) and 1,218 persisted deliveries (`test:persistence`). The following `npm.cmd run` checks ran sequentially. Live latencies are conservative commit-to-receipt upper bounds in milliseconds. Replay is separate.

| Check              | Live receipts |   p50 |    p95 |    p99 |    Max |
| ------------------ | ------------: | ----: | -----: | -----: | -----: |
| `test:ws50`        |   1,500/1,500 | 21.16 | 131.22 | 149.28 | 151.23 |
| `test:distributed` |   2,500/2,500 | 24.21 |  42.73 |  50.55 |  52.40 |

The distributed run split 25 clients per hub over 218–267. The longest persisted interval was 2,522 ms. Neither run had missing, duplicate, invalid, out-of-order or one-second receipts. Ten returning clients recovered all 60 missed receipts across game end at 250. Separate hub recovery matched 135/135 replays. `test:live` resumed through 5 and received 6. Its first startup was 7,207 ms past the fixture deadline before any persisted interval. `test:timing` peaked at 2,568.39 ms over 30 intervals. `test:mixed` matched 1,643 receipts including 12 replays with a 2,520 ms maximum database gap.

Lint, formatting, typecheck, build and all 160 integration tests passed. The first development browser run caught a disabled signup field when the score was delayed. Text fields now remain editable while the button and handler prevent submission. Editing during that run also triggered a second snapshot in the handoff test. With the source fixed in place, all 54 development cases passed. The 12 production-build cases passed again, including Enter on offline drafts and a same-tab reconnect before logout.

The first local Compose startup returned a failure despite eight healthy containers at inspection. The cause is unresolved. A fresh isolated `test:production` run passed without changing thresholds. Caddy returned the expected script and manifest MIME types with revalidation and a 404 for a missing chunk. The phone viewport rejoined WSS after a hub stop, then closed the tab and relaunched the saved card offline over local HTTPS.

The Caddy probe measured 2,500/2,500 live receipts over 39–88, split 25 clients per hub. On the shared Docker clock, stored time to receipt was 29/82/195/198 ms at p50/p95/p99/max. The longest persisted interval through 96 was 2,507 ms. Ten reconnects replayed 60 receipts in at most 102.53 ms per client. Another 340 live receipts peaked at 38 ms. There were no missing, duplicate, inverted, mismatched or over-budget deliveries. Separate fault drills deliberately stopped both simulators (17,162 ms gap) and restarted the stack (36,854 ms late at 36). The restore resumed beyond 97.

The later public browser checks are above. A physical phone check remains open. In a normal phone browser on the approved HTTPS release, wait for **Available offline** in the chase, record both cards and sequence, close the tab, use airplane mode and reopen the root. Compare both innings, verify the timestamp survives reload and reconnect after an over. Check ordered recovery and the current game against public history.

## Groq incident and local repair

**Production evidence, 26 December 2026.** The [launch](#public-launch) ran the previous release. The owner later matched these Groq dashboard counts to the five 20B recap attempts. Times are UTC. Two overlapping owner exports describe the same incidents. Each event is counted once. No provider payload, identifier or user text was retained for debugging.

| Time         | HTTP | Input | Output | Stored outcome |
| ------------ | ---: | ----: | -----: | -------------- |
| 17:26:03     |  200 |   370 |    132 | invalid        |
| 17:26:18     |  200 |   370 |    265 | invalid        |
| 17:27:04     |  200 |   370 |    282 | invalid        |
| 17:31:20     |  200 |   377 |    131 | invalid        |
| 17:31:35.821 |  400 |   377 |    384 | configuration  |

The fifth request took 587.104 ms at the provider. Groq reported `json_validate_failed` with type `invalid_request_error`. The old adapter discarded the body, so HTTP 400 became an infinite model stop. The next chat review could not reserve capacity and returned 503. The ledger retains the unknown charge even though the owner later obtained counts. The four earlier responses have no stage-specific evidence. Locally, removing only the final period rejected an otherwise supported old paragraph. This demonstrates fragility without attributing a particular rejection to punctuation.

The fifth output exactly matched the [completion ceiling](https://console.groq.com/docs/api-reference). [Reasoning effort](https://console.groq.com/docs/reasoning) was low. Reasoning and the long visible response could have competed for space. No breakdown, finish reason or failed text establishes truncation. [Strict structured output](https://console.groq.com/docs/structured-outputs) constrains the format. It cannot make application-level prose comparison reliable. Keep 384 for now. Raising it to 512 would reserve 128 more units per attempt or 40,832 extra units over 319 calls. That adds up to $0.01470 of unknown-usage exposure without demonstrating a benefit.

A later read-only production check at 18:18:50 UTC found both the 20B stop and a separate 120B Ask configuration stop since 17:58:50. All ten services were healthy at sequence 1,389. There were two failed and nine untouched pending recaps. Granite had 1,388 ready lines, one new pending ball and 12 timeout charges. Every delivery was published, with persisted gaps of 2,492–2,508 ms. The application ledger and aggregate bins agreed on 1,414 requests. No production repair or new provider probes were performed during this investigation.

**Ask evidence.** The 120B application reservation was recorded at 17:58:50.214539 UTC. The owner reports a Groq event at 17:58:50.246 UTC with HTTP 400, `invalid_request_error`, `json_validate_failed`, 694 input tokens, 66 output tokens and 270.808 ms provider latency. The first operation name at `/operations/0/name` failed its enum. The rejected value and original question are unknown. There is no evidence of exhaustion at the 512-token ceiling. This is a distinct generation error from the 20B failure. Provider timing cannot establish an exact application ledger match or authorize clearing either stop.

**Focused verification.** `npm.cmd run test:ask` passed 144/144. The two new synthetic cases send the observed 400 signature or an invented out-of-list operation inside HTTP 200. Both return 503 with no answer execution, automatic retry or persistent stop. Each then answers the top scorer, last delivery and current score suggestions using fixture data. An unsupported question needs no further call. The mock supplies token counts to test settlement. Production counts stayed unknown in the application. The Groq, inference and capacity tests passed 21/21 separately. The existing planner already lists all 12 operations, pairs rankings with `get_leaders` and validates metrics locally. The evidence does not justify changing the prompt, widening the enum or adding paid retries. Real success rates remain unverified.

**Local checks.** The mock repeats the five HTTP statuses and token counts across two innings. It deliberately models invalid selections on the first four requests and returned usage on the fifth. Separate tests cover missing usage. A healthy moderation response, invalid moderation response and successful recap follow. Other cases cover transport errors, bounded bodies, privacy, permanent and temporary stops across fresh pools, stale claims, admission limits and one-time correction.

The independent delivery scorebook in `tests/ai/verify-recaps.ts` checks 500 seeded full games plus seven scripted edge cases, 1,014 innings in all. The 507 chases include 270 wins, 228 defences and nine ties. Each of 38,718 offered orderings was rendered with rotating phase and lead choices. Checked every rendered claim, distinct highlight, range and public event shape. The mean serialized Groq body was 1,426 bytes, peak reservation 2,178 units and longest compact selection 54 UTF-8 bytes. Those sizes exclude actual model reasoning. The test does not estimate real provider acceptance.

The [labelled moderation set](tests/moderation/evaluation.ts) has 10 safe cases and 12 abusive ones. With an always-allow stub the supplementary check caught eight abusive examples, missed four contextual cases and vetoed zero safe examples. A label-returning stub verifies decision handling only. Quotations can be overblocked and unseen slang or harassment can evade patterns. For a separately approved real evaluation compare raw and final decisions independently by case index. Require correct final classifications, check safe and abusive chat status codes and verify rejected messages are absent from storage and both hubs. The opt-in local `smoke:moderation -- --evaluation` mode uses the metered path and makes up to 22 real calls. Keep it out of CI.

**Windows regression results before the two additional Ask cases.** Used Node 24, Edge, loopback PostgreSQL and Redis with disk-backed Docker storage, one suite at a time. Lint, formatting, type checking and build passed. Unit and contract tests passed 332/332, AI 258/258, recap 38/38, browser 54/54 and observer 3/3. Integration passed 158/158. These selections overlap. The cricket check completed 240,136 deliveries in 1,000 games.

Two API processes each served 25 uninterrupted clients for sequences 218–267, including a game change. Each row shows milliseconds. Direct live latency uses the start of the commit bracket as a conservative bound. Replay is counted separately.

| Local check                        |   Min | Median |    p95 |    p99 |    Max |
| ---------------------------------- | ----: | -----: | -----: | -----: | -----: |
| Combined live, 2,500/2,500         |  7.52 |  13.44 |  27.72 | 120.31 | 122.00 |
| Combined stored intervals          | 2,472 |  2,498 |  2,517 |  2,526 |  2,526 |
| Distributed live, 2,500/2,500      |  7.02 |  11.15 |  20.82 |  24.16 |  25.85 |
| Distributed stored intervals       | 2,480 |  2,501 |  2,511 |  2,517 |  2,517 |
| Cross-hub recovery live            |  6.31 |  10.14 |  25.34 |  44.26 |  45.45 |
| Local HTTPS/WSS live, 2,500/2,500  |    17 |     29 |    134 |    200 |    203 |
| Local HTTPS/WSS stored intervals   | 2,489 |  2,500 |  2,505 |  2,511 |  2,511 |
| Local HTTPS/WSS reconnect catch-up | 87.14 |  98.99 | 163.22 | 163.22 | 163.22 |

For `npm.cmd run test:combined -- --ask=normal --summary=incident` two recap generation failures preceded success on all 50 sockets. The next job received a real ledger cooldown from a mock 429. Ask passed 9/9. Of 294 chat reviews, nine blocked, four timed out and four returned invalid decisions. Those four fixtures, in rounds 10, 20, 30 and 40, reduce the expected accepted count from 281 to 277. Seven slow reviews succeeded. All 13,850 expected message copies arrived. Two additional guests each replayed 249–250 from cursor 248 and received 96/96 live frames combined, maximum 122.06 ms. Both workloads had zero missing, duplicate, invalid, out-of-order or one-second live frames. The synthetic workloads use distinct provider scopes. Integration tests separately exercise same-provider limits.

The combined writer had no pool waiters. Each API peaked at 22 queued acquisitions, maximum wait 246.13 ms across hubs, without a PostgreSQL timeout. Failover delivered 2,164/2,164 including 135 replays. The Redis outage check delivered 30/30 and the backlog drained. With 35,245 and 246,715 ledger entries the 60-admission bursts peaked at 467.89 and 368.32 ms respectively, eight busy connections and two waiting. Usage queries took 4.129 and 4.480 ms in the measured plans.

Both isolated production rehearsals passed. Ten WSS reconnects replayed 60/60 with another 340 live deliveries (maximum 346 ms). Losing one simulator with a warm peer kept intervals within 2,624 ms. Deliberately stopping both caused a 32,214 ms gap, and a full restart yielded a separate 36,524 ms late sample. A separate restored database advanced from 103 to 105. The mock AI overlay verified activation, metering across all four routes, a one-time corrected recap, repeat refusal, the five-message window, fail-closed chat and recovery. During provider downtime its four stored intervals were 2,496, 2,487, 2,499 and 2,502 ms.

**Failures retained.** The first overlapping run had stored gaps of 4,272 and 3,094 ms and one Ask 503. A serial run exposed the incorrect 281-message expectation. Another failed an aggregate guest assertion with a 1,565 ms database attempt at sequence 226. Lock read took 2.03 ms and computation 0.05 ms. The stored timestamp was only 9 ms late, but acknowledgements were 4,016 ms apart. The original aggregate cannot establish a lost frame or the precise source of delay. The harness now records every attempt, per-client sequence, replay boundary and timing before the other workload assertions. It reads the worker's persisted backoff once instead of polling at 40 queries per second. Subsequent combined runs peaked at 131.18, 298.91 and 122.00 ms live. Sequence 226 took 284.54 ms including a 240.15 ms commit bracket in the second, then 29.12 ms in the last. The final run's slowest database attempt took 127.95 ms. The previous distributed run peaked at 227.11 ms live and 2,713 ms between stored deliveries.

An early type check caught a newer runtime API in a helper. One AI run overlapped an edit to the shared reader. Later runs hit fixture timeouts and a cooldown assertion that included observation delay. The test now checks both stored deadlines against settlement and requires one rate record. Two browser runs timed out dropping different temporary schemas. Another received chat 503 alongside a Redis command warning. Local PostgreSQL also showed a WAL sync wait. Test setup now applies the same migration statements atomically like the real migrator. A full integration run after Docker rehearsals timed out starting two hubs. Both then tried to send on closed IPC. Reproduced the late send with a held loopback Redis handshake. The late test hub now shuts down cleanly and the parent still reports its original timeout. The subsequent full run from idle fixtures passed. No deadline or latency limit changed. Disk pressure is plausible. No measurement proves a common cause. Earlier mocked provider downtime included 3,473, 3,513 and 3,587 ms scoring gaps. A separate run measured 2,496–2,502 ms. Keep these failures distinct from tests that deliberately stop both writers. Require fresh public verification after any authorized rollout.

## Public launch

On 26 December 2026 UTC the deployed release was `d2815ed3897bf4902c65f4adfe9e94be05d137af`. The external observer ran from Windows with Node 24.24.0 over trusted public HTTPS and WSS. The observer code and offline tests are in `3b492e9`. The release and server images did not change. The observer joined before play. The first delivery was created at 17:21:00.682 UTC. The first game ended at 17:31:15.683. The primary measurement included sequence 251. Usage and recovery below use the later fixed checkpoint at 288.

The host's 229 release files matched the approved archive. The encrypted seed checkpoint matched all 13 application table counts, both hubs were ready and there were no deliveries, activation records or requests. The two match-locked cursors were initialized at zero before enabling the hubs one at a time, then both generation workers, then the primary and standby simulators. Each inference process verified its mounted file as UID 1000, routing, continuous caps, shared database and enabled accounting trigger. The base settings were preserved. The approved estimated rolling limits were 10 US cents for Cloudflare and 15 for Groq. All ten containers were healthy with zero restarts after the backup. Two AI features were unavailable despite healthy containers.

### Public functional checks

| Area      | Observed result                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1        | Guest reads worked. A role override at signup still produced a fan. Signup 201 and login 200 returned the safe user contract and token. The Bearer fan received 403 on simulation. No manual ball was created.                                                                                                                                                                                                                               |
| M2        | Coast 161/5 at sequence 122, Hills 147/8 at 247. Coast won by 14 runs. The chase began 2,503 ms after the first innings. Game 2 began at 248 after 2,500 ms. Replaying public scoring facts through 271 matched the snapshot, scores, rate, wickets, legality and strike. Only the primary logged committed progress. The first delayed log was the old seed deadline at startup, before any inter-ball interval.                            |
| M3 and G1 | Two hubs registered 25 connections each in the initial burst. Both handled returning clients. The stable sample and rollover replay passed the checks below.                                                                                                                                                                                                                                                                                 |
| M4        | The fan predicted 6–10 for over 6. A duplicate received 409. A new attempt immediately after the first delivery at 32 received the distinct window-closed 409. Seven runs earned 10 points in the stored receipt, HTTP standings and live leaderboard.                                                                                                                                                                                       |
| M5        | Initially five attempts across both hubs went through 20B moderation. Four were accepted and delivered once each, one returned 422 and was absent from history and live traffic. The sixth returned 429 within 718 ms of the start. One of two insults about an imaginary robot was accepted. After the recap fault, a seventh legitimate submission returned 503 without a new moderation reservation or storage. **New chat unavailable.** |
| M6        | Granite selected a valid line for each first-game ball. At sequence 25 Ask correctly reported 37/1 after 4.0 overs and 9.25 runs per over. A weather question was refused without a model call. A score question at 281 matched the stored game 2 snapshot after the 20B fault.                                                                                                                                                              |
| M7        | Fresh Edge 159 contexts at 390 × 844 and 1440 × 900 displayed live updates on Live, Scorecard, Predict, Chat and Ask. No horizontal overflow, page errors or HTTP errors in these runs. Both rejoined from 53 through 55. Separate browser-only checks held or aborted a local read for loading and retry, and withheld frames in one tab for Live → Delayed → Live. The failed recap label was visible.                                     |
| G2        | **Failed, 0/2.** Three invalid results exhausted the first job. The second returned one invalid result then a configuration error. No highlights or generated narrative were accepted.                                                                                                                                                                                                                                                       |

Two synthetic accounts, four Ask submissions and seven chat attempts were used. The final 20B failure at 17:31:36 UTC set an infinite model cooldown. No later 20B reservation was observed. The ledger does not preserve the provider response body or exact cause. No retry override, cooldown removal, provider switch or validator change was made. This blocked moderation and recaps at launch. The 27 December observations above describe the later deployment.

### Delivery and replay on the public origin

The [observer](#external-delivery-observer) checked sequences 1–241 for 50 simultaneous clients. All **12,050/12,050** receipts were live. There were zero missing, duplicate, inverted, mismatched, invalid or uncertain receipts. The whole sample through 251 included 12,480 live and 70 replay receipts, 12,550/12,550 in total. No socket errors, unexpected closes, sequence gaps or invalid frames were recorded. No live upper bound reached 1,000 ms. No persisted interval exceeded 3,000 ms.

| Milliseconds                           |    Min | Median |    p95 |    p99 |    Max |
| -------------------------------------- | -----: | -----: | -----: | -----: | -----: |
| Stable creation-to-receipt lower bound |   1.38 |  11.74 |  21.48 |  38.27 |  80.62 |
| Stable creation-to-receipt upper bound |  35.36 |  44.34 |  54.19 |  71.01 | 115.51 |
| All live upper bounds                  |  33.60 |  44.27 |  53.99 |  70.82 | 115.51 |
| Stored intervals through 251           |  2,492 |  2,500 |  2,502 |  2,503 |  2,508 |
| Reconnect to ready                     | 117.96 | 133.03 | 150.29 | 150.29 | 150.29 |

Ten clients disconnected at 241 for 16.315 seconds. Each replayed 242–248, crossed the result at 247, then received 249–251 live in order. The remaining 40 stayed connected. Each hub logged five reconnects in that burst. The upgrade did not expose a hub header. Distribution comes from registration times and server counts, which also showed unrelated connections.

The synchronized host clock was about 6.44 seconds ahead of the external client's monotonic epoch. The 163 authenticated clock samples had median round trip 27.32 ms and maximum 45.79 ms with no sampling errors. The intervals above use bracketing samples, including transport uncertainty. Commit timestamp tracking was off. The upper bounds include time inside the scoring transaction. They are conservative evidence for fan-out under these conditions on this route.

The host was sampled every four seconds over the observation, including simulator startup. CPU non-idle time including I/O wait was 12.66% median, 20.03% p95 and 79.77% peak. RAM used by the available-memory measure peaked at 2,017 MiB of 7,776 MiB. Swap use was zero. Root usage peaked at 6.61 GiB with at least 40.77 GiB available. The 30-second hub samples showed at most five connections per hub, at most one busy on A and two on B, zero waiting and zero slow clients. Shorter pressure spikes could be missed. This is a single-host observation.

### Inference and cost at sequence 288

The first ball was pending on receipt. Its matching commentary arrived 2,605 ms later on the reference socket. The provider call took 1,710 ms. The observer matched all 241 stable commentary events with history on that socket with no duplicates. The first game had 247 deliveries, 247 attempts, 247 distinct successful events and 247 grounded UTF-8 lines. The game included 13 wickets, 35 fours, three sixes, six wides, a no-ball, four byes and four leg byes. The public checks recomputed the allowed selection for each line. Six first-game commentary requests were still open at the next delivery's creation. At checkpoint 288, 288 ready lines and distinct events matched 288 attempts. Viewer count did not multiply inference in this run.

| Feature and model              | OK / failed / 429 | Input / output tokens | Unknown | Gross USD from known tokens | Latency ms median / p95 / max | Retries / terminal jobs |
| ------------------------------ | ----------------: | --------------------: | ------: | --------------------------: | ----------------------------: | ----------------------: |
| Cloudflare Granite 4.0 H Micro |       288 / 0 / 0 |        23,778 / 1,732 |       0 |                  0.00059821 |           814 / 1,763 / 4,322 |                   0 / 0 |
| Groq GPT-OSS 120B Ask          |         3 / 0 / 0 |           2,089 / 242 |       0 |                  0.00086119 |               314 / 418 / 418 |                   0 / 0 |
| Groq GPT-OSS 20B moderation    |         5 / 0 / 0 |           1,227 / 133 |       0 |                  0.00025647 |               130 / 318 / 318 |                   0 / 0 |
| Groq GPT-OSS 20B recaps        |         0 / 5 / 0 |           1,487 / 810 |       1 |                  0.00054439 |               474 / 612 / 612 |                   3 / 2 |

At the checkpoint all 301 reservations were finished. There were zero pending or processing jobs and no pending age. The two failed recaps are terminal. Later innings can queue while 20B is blocked. The unknown attempt retained its 1,998-unit reservation at the output price, adding $0.00071928 to the Groq guard. Groq known usage was $0.00166205 and accounted usage $0.00238133. Including Granite, the gross guard estimate was $0.00297954. These use [the project's rates](#selected-operating-forecast), without dashboard or invoice verification.

- At 34,560 balls/day the 288-ball sample implies 6,511 neurons/day and 7.18 US cents/day before credits. With 10% additional attempts, that becomes 7,162 neurons and 7.90 cents, above the previous 6,729-neuron projection but below the 10,000 free allocation and 10-cent guard if other usage permits. At that rate, modeled application usage fits the free allowance. No paid upgrade was enabled.
- For comparison, 132 paid questions/day at the measured mean would cost 3.79 cents/day, about $1.37 over 36.05 days. This scenario assumes 20B remains paused. No such fan traffic has been measured. With no questions and 20B still blocked, only Granite would make new calls.
- A hypothetical restored workload of 132 questions, 263 reviews and 290 recap attempts/day would cost Groq about 9.09 cents/day or 9.99 cents with 10% more attempts. The earlier allowance estimate was 10.72 cents. The recap proxy uses four **invalid** responses with known usage. It cannot establish the cost of a successful recap. Repeating five attempts every 247 deliveries would require about 700 recap attempts/day, above the 400/day cap. Recovery capacity is unproven.
- From first play through 31 January 2027 IST, about 36.05 days, the 10% scenarios imply $2.85 Cloudflare gross before allowances and $3.60 Groq for the hypothetical restored mix. The latter implies about $3.10 in a full 31-day month at this historical mix. Existing account use, traffic, failures and quotas can change that outcome. No billing dashboard was checked.

### Live recovery check

An exported repeatable-read snapshot captured game 2 at 49/2, 41 legal balls, sequence 288. The database stream and five separate configuration envelopes were encrypted on the host and transferred off-host with pinned hashes. A networkless temporary PostgreSQL 17.9 restore matched all eight ordered migrations, all 13 application table counts, trigger, chat positions, both activation boundaries, ledger digest, accounting totals and match, game and scorecard hashes. A runtime-role change inside the disposable restore rolled back correctly. The isolated container was removed. The seed backup was preserved. No live failover, billing audit, automated retention or long-term availability test was performed.

## External delivery observer

Use [the read-only observer](tests/production/observe.mjs) only with authorization for the target. The local WS50, distributed and production rehearsal commands create fixtures or manipulate isolated services. Never use them on a deployed service.

On Node 24 after `npm.cmd ci`, run `npm.cmd run build:shared` and `node --test tests/production/observe.test.mjs`. Those tests use synthetic timestamps and receipts with no network. The observer module has no default target or automatic run. Import `observe` on the external machine and call `await observe(origin, readClock)` once, with an HTTPS origin without a trailing slash. Supply an independent, bounded, authenticated time reader. For example, over an already verified persistent SSH channel, send one line and read one freshly sampled Unix millisecond timestamp from the database host per call. Return the number from the async function. Do not cache replies or use an unsolicited stream. Keep credentials and operator connection settings outside the checkout.

The observer reads the demo watermark and delivery history over HTTPS and opens 50 WSS connections with normal TLS validation. Only the server's ready marker ends replay. A new HTTP watermark after all 50 are ready starts the stable sample. After at least 120 deliveries the observer looks for a late chase, disconnects ten clients for at least 15 seconds and aims to span a natural rollover. It checks each saved cursor against the offline HTTP watermark and requires a subsequent live ball after replay. It compares each viewer separately with committed history through a fixed endpoint. Commentary may finish after a ball. Immutable fields must agree. Check hub registration times and pool samples independently on the server.

Receipt time is taken at callback entry using a monotonic clock. A host time sample between local send and receive bounds the offset even on an asymmetric network. Every four seconds the observer takes a new sample. It intersects the bracketing intervals with a 1 ms allowance plus 1 ms per second of relative drift. This assumes no clock step and drift within that allowance. Missing, inconsistent or distant brackets make receipts uncertain. PostgreSQL floors creation time to milliseconds after the row lock and before commit. The lower bound applies to creation, while the upper bound also conservatively covers commit to receipt. Exact commit latency is unavailable. Never subtract estimated network time from a receipt.

Inspect the returned report. Require 50 clients, at least 6,000 stable live receipts, complete ordered recovery for ten clients, both hubs serving traffic, and zero invalid frames, gaps, losses, duplicates, inversions, mismatches, unexpected closes or errors. Check the stable sample separately from all live receipts, excluding replays from latency. Require no uncertain timings, every upper bound below 1,000 ms, and positive persisted intervals at most 3,000 ms. Check that the intended game and innings transitions occurred. Medians average the two middle values for even samples. p95 and p99 use nearest rank.

## Local verification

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
npm.cmd run test:chat
npm.cmd run test:persistence
npm.cmd run test:timing
npm.cmd run test:mixed
npm.cmd run test:live
npm.cmd run test:ws50
npm.cmd run test:distributed
npm.cmd run test:predictions
npm.cmd run test:viewers
npm.cmd run test:combined
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm.cmd run test:e2e
```

The browser check starts its own API and Vite on loopback ports 4311 and 4312. Keep the test services running. Each browser test owns a fresh schema in the verified test database. The fixtures use the real delivery writer with controlled deadlines. Run the suites in sequence to avoid competing with the timed checks. The example uses installed Edge. For bundled Chromium, leave `PLAYWRIGHT_CHANNEL` unset and run `npx playwright install chromium` first. CI uses Chromium on Ubuntu.

Run `npm.cmd run test:unit` or `npm.cmd run test:contract` for focused checks. The integration suite uses isolated PostgreSQL schemas and Redis namespaces. The Redis restart test launches its own loopback container from the Compose test image with `--pull=never`, pauses commands and replaces that container on the same port. Keep Docker available to the test runner. It leaves Compose services and volumes alone. To check development storage, follow the [startup instructions](README.md) and run these in a second terminal.

```powershell
(Invoke-WebRequest http://127.0.0.1:3000/api/health).Content
(Invoke-WebRequest http://127.0.0.1:5173/api/ready).Content
```

## Owner comparison and selected routes

The owner ran `tests/ai/compare.ts` against the same ten synthetic deliveries on each real provider. Each route returned ten accepted choices, zero rejections, ten distinct selected sentences and no adjacent repeats. The owner supplied these results and independently checked the database. They were not reproduced by the automated suite.

| Commentary model                                 | Input / output total | Mean input / output |   Min / mean / median / max ms | Paced RPM | Estimated known USD |
| ------------------------------------------------ | -------------------: | ------------------: | -----------------------------: | --------: | ------------------: |
| Cloudflare `@cf/ibm-granite/granite-4.0-h-micro` |             740 / 60 |              74 / 6 | 617 / 1,029.30 / 992.5 / 1,568 |     3.872 |           0.0000193 |
| Groq `openai/gpt-oss-20b`                        |          1,845 / 641 |        184.5 / 64.1 |      276 / 403.4 / 404.5 / 470 |     4.037 |          0.00054441 |

The paced test confirmed JSON selection and usage reporting on the owner's routes. It did not test the 24 RPM cadence, linguistic quality over long sequences or actual billing. The existing comparison command below is retained for reproducibility. Do not repeat it for endurance verification.

| Owner-checked ledger | Successful requests | Input / output total |
| -------------------- | ------------------: | -------------------: |
| Ask, Groq 120B       |                   1 |             696 / 87 |
| Commentary, Granite  |                  10 |             740 / 60 |
| Commentary, Groq 20B |                  11 |          2,061 / 703 |
| Moderation, Groq 20B |                   1 |             243 / 32 |
| Summary, Groq 20B    |                   1 |            363 / 258 |

All 24 succeeded. The eleven Groq commentary rows include the earlier 216/62 smoke call. The ten paired calls alone determine the comparison means.

### Selected operating forecast

The table retains the ten-call comparison for reference. Use the [owner's endurance measurement](#owner-run-granite-endurance) for daily Granite planning and the [production limits](OPERATIONS.md#capacity-and-spending-gates) for admission.

This earlier projection used 37 full days, ₹90/USD, the 74/6 Granite observation, and the individual Groq observations above. It applied 10% extra attempts at the same average usage to all four features. This is planning arithmetic. Short test samples, unrelated account traffic, daily variation, unknown usage, tax and FX can change actual spend.

| Feature            | Daily requests | 37 days before retries | Input / output USD before allowances | USD with retries after assumed allowances |
| ------------------ | -------------: | ---------------------: | -----------------------------------: | ----------------------------------------: |
| Granite commentary |         34,560 |              1,278,720 |                        1.609 / 0.859 |                                         0 |
| Groq summaries     |            290 |                 10,730 |                        0.662 / 0.997 |                                    1.8246 |
| Groq Ask           |            132 |                  4,884 |                        1.122 / 0.302 |                                    1.5658 |
| Groq moderation    |            263 |                  9,731 |                        0.402 / 0.112 |                                    0.5655 |

[Cloudflare pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) gives 1,542 neurons per million input tokens and 10,158 per million output tokens. [Granite](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/) lists $0.017/$0.112 per million. At the measured mean each request uses 0.175056 neurons. That gives 6,049.94 daily before retries and 6,654.93 at 38,016 attempts, leaving 3,345.07 of the account's 10,000 daily allowance. This leaves 33.45% headroom if unused elsewhere. The break-even condition is `1542 × mean input + 10158 × mean output <= 10^10 / 38016`. With six output tokens the maximum mean input is 131.06. With 74 input tokens the maximum mean output is 14.66. These are separate bounds.

[Groq 20B](https://console.groq.com/docs/model/openai/gpt-oss-20b) costs $0.17/$0.36 per million and [120B](https://console.groq.com/docs/model/openai/gpt-oss-120b) $0.33/$0.71. The combined model is $3.5963 (₹324) before retries and $3.9559 (₹356) including retries across 1,304,065 base requests. Doubling Ask and chat volume only gives $6.0872 (₹548) with retries. Raising commentary attempts by another 60% would take usage to 10,647.89 neurons/day. Free usage could stop. Above the allocation [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) is required, with a $5 monthly minimum plus $0.011 per thousand extra neurons. There is no automatic upgrade or paid fallback. [Groq free quotas](https://console.groq.com/docs/rate-limits) cannot sustain the supporting workload. Confirm the actual account limits, billing eligibility and provider dashboards before budgeting ₹300–₹500. The older scenarios further below predate the paired observations.

## Granite endurance

Run `npm.cmd run test:granite` for the full offline fixture with the test services running. The Windows wrapper below without a switch performs the same mock run, including prerequisite checks and service lifecycle. `npm.cmd run test:granite-faults` exercises short mock runs for a locked row, malformed selections, absent usage, 429, cancellation, slow inference and two workers competing for the same row. The budget tests also race sends near the ceiling.

Only after separate authorization for up to 120 real requests, in a fresh PowerShell 7 shell at the repository root, use:

```powershell
& .\ops\granite-endurance.ps1 -ApproveGranite120
```

Use installed Node 24, the locked dependencies and local Docker Desktop. The wrapper starts only missing test services, builds shared code and prompts for an account ID and scoped Workers AI token. It pipes credentials to one process, clears temporary variables and stops only test services it started. The driver verifies the fixed loopback test database and non-superuser role, migrates a UUID schema, uses that namespace in Redis and drops only that schema on exit. Preserve the sanitized report and reconcile usage with Cloudflare. No secrets belong in environment files, arguments or reports.

The owner process takes a database session lock to exclude a concurrent run. Two child hubs and a publisher have no evaluation credential. Each committed sequence schedules a single job using the normal worker. If a claim skips a locked row, the job can recheck that sequence for 1.5 seconds before giving up. There is no autonomous worker, backfill, external retry or Groq route. Shared PostgreSQL admission precedes an additional synchronous check and debit in the only process able to send. Per run the caps are 120 attempts, 32,000 reserved or accounted tokens and 60 estimated neurons. Each call reserves request bytes plus 256 and at most 16 output tokens, with a 1,200-unit upper bound. Two calls can be active. Unknown usage keeps the full reservation. The first failure, invalid output, missing usage, cooldown or budget refusal stops new provider work while the simulator continues. Actual charges depend on the external tokenizer and account. Re-running the command would start a new allowance and needs separate authorization.

A passing run requires 120 validated lines, matching ledger totals, and no duplicate publications. Fifty sockets remain live throughout the 120 deliveries. Ten then reconnect to the other hub using a deliberately older saved cursor to check six-item replay. The driver compares scoring facts with PostgreSQL and checks mutable commentary separately. The report separates provider latency, commit acknowledgement to worker completion and commit to client line delivery. It measures live score latency from just before COMMIT and samples unresolved queue depth and age every half second. Review examples for factual accuracy, naturalness and whether the editorial choices are useful. Five minutes cannot establish month-long capacity or billing.

### Owner-run Granite endurance

The owner ran `ops/granite-endurance.ps1` in real mode with `@cf/ibm-granite/granite-4.0-h-micro` and supplied the following results. The driver reported verification success. Codex did not repeat the real evaluation. Delivery and reconnect timings cover local clients and hubs with a remote model.

All 120 planned deliveries committed. There were 120 real requests, zero mock hits, 120 successful outcomes, 8,963 input tokens, 720 output tokens and zero unknown usage. The ledger matched. The 37 skipped local claims did not add provider requests. Peak rolling rate was 25 RPM, with zero rate limits or failed attempts.

There were 120 validated lines and 120 publications. No commentary was missing. There were no duplicate publications, duplicate client lines or mismatched client lines. The sampled queue peaked at two and finished empty. The selections yielded 72 distinct lines, three adjacent repeats and zero rejections. These counts do not measure naturalness or independent cricket accuracy.

| Owner measurement (ms)                      |   Median |      p95 |      p99 |      Max |
| ------------------------------------------- | -------: | -------: | -------: | -------: |
| Provider                                    |      805 |    2,012 |    2,632 |    3,439 |
| Commit acknowledgement to client commentary | 1,451.37 | 2,680.51 | 3,466.16 | 4,014.14 |
| Live delivery from before COMMIT            |    11.55 |    18.62 |    27.63 |    39.23 |

Fifty clients received 6,000/6,000 live scores. Missing, duplicate, invalid, out-of-order and at-least-one-second receipts were all zero. The maximum persisted interval was 2,521 ms. Ten clients recovered 60 deliveries in at most 46.32 ms using older cursors. Writer and socket errors were both zero. Commentary sometimes arrived after the next ball. Score delivery has a separate latency requirement.

Across the 120-call historical test, measured usage increased by 21.24 neurons, about 9,040 input tokens and 720 output tokens. This delta describes that workload only.

The application estimated 21.134706 neurons. The dashboard increased by 0.105294 more, about 0.50% above the estimate. The cause is unknown. Use the higher **21.24 / 120 = 0.177 neurons per attempt**. At 2,500 ms per delivery, 34,560 attempts use 6,117.12 neurons per day. With 10% additional attempts, 38,016 use 6,728.832 and leave 3,271.168 of 10,000 before any other account traffic. This assumes the same mix of prompts and replies. Five minutes cannot establish full-game usage, production performance or sustained availability.

### Sizing a full game

Run `npm.cmd run build:shared` then `node --import tsx tests/ai/granite-sizing.ts`. The offline fixture passes scored games from seeds 1–100 to the actual compact request encoder with sending disabled. Each reservation counts UTF-8 body bytes plus 256 and the 16-token completion ceiling. These are admission units. They cannot measure billed token counts.

| Sample                 | Deliveries | Mean units | Max units |
| ---------------------- | ---------: | ---------: | --------: |
| Opening sample         |        120 |     710.34 |       772 |
| First innings          |     12,270 |     715.86 |       788 |
| Chase                  |     11,479 |     756.74 |       788 |
| All                    |     23,749 |     735.62 |       788 |
| Free hits              |        234 |     761.73 |       782 |
| Game-ending deliveries |        100 |     772.27 |       788 |

Overlapping categories include 705 wides, 230 no-balls, 105 byes, 254 leg byes and 101 run-outs. Their respective maxima were 711, 730, 713, 716 and 720. The sample peak fits the 1,200-unit evaluation guard. Production uses rolling limits. Longer chases and unusual game endings warrant monitoring across full games. At this sample's mean game length, the simulator would produce about 291 recaps/day. The planning assumption of 290 is not an upper bound.

At 38,016 attempts, charging 788 throughout would need 29,956,608 units and exceed the 14 million daily cap. Known usage replaces the estimate. The new PostgreSQL capacity test seeds 38,014 completed calls at 75 input and six output tokens and the 788-unit initial reservation. A seven-cent ceiling denies the next call. Ten cents admits two outstanding calls, retaining 1,576 unknown units in addition to 3,079,134 settled tokens. This tests the ledger, without real traffic. Even below the token cap, lost usage priced at the output rate can stop work early. At 788 unknown units each, ten cents allows just 1,133 such calls with no other usage.

For sensitivity only, scaling the published neuron formula by the observed ratio `21.24 / 21.134706` gives about 8,220 neurons/day at 100 input and six output tokens, 9,398 at 120 and six, and 10,174 at 120 and eight. This assumes 38,016 attempts and a constant discrepancy, which is unverified. The unadjusted free allowance is also exceeded in the last case. Track actual usage and [spending gates](OPERATIONS.md#capacity-and-spending-gates) independently.

### Local route and fault checks

The historical release candidate `d2815ed3897bf4902c65f4adfe9e94be05d137af` passed its hosted workflow. A Git tar export with `tar.umask=0022` contained 229 tracked files and 1,884,160 bytes. SHA-256 was `4134d6bcac82e0750c6409c08b1f8149e7a0a465bc94fe7d268980c639f5b82c`. The embedded revision, every file name, mode and Git blob ID matched. The release includes eight SQL migrations through 0007. Later local report decoding and test changes are outside this archive.

On 26 December 2026, `node tests/production/ai.mjs` ran from the extracted archive on Docker Desktop with an internal mock provider. It verified all four routes, two hubs, a five-message burst, moderation, grounded questions and a completed recap. The initial 124 deliveries stayed outside commentary activation. Seven later lines were ready at the sample. During the mock outage, chat failed closed and persisted intervals were 2,501 / 2,496 / 2,500 ms. The affected line recovered and scoring continued after the workers stopped. This rehearsal measured local behavior only.

Local validation also resolved the base public definition and its AI overlay with dummy settings, without starting public services. Both used the pinned image tags and only Caddy published ports. The selected routes, secret mounts and inference network membership matched the limits and profile. In the isolated test database a read-only check after repeated migration found eight distinct migration hashes, the expected 0007 digest, one enabled `count_usage` trigger and UTF-8 server and client encodings. No production database was migrated.

In an earlier rehearsal the mock production overlay recorded exactly the four expected feature/provider/model combinations among successful requests. The first 124 deliveries remained outside the live commentary activation boundary. The summary completed and 11 new lines were ready at the sample. Five successive messages across both hubs succeeded, the sixth returned 429, abuse returned 422 and both Ask requests returned answers. With the fixture provider stopped, chat returned 503 and persisted no new message. Four persisted intervals were 2,498 / 2,498 / 2,501 / 2,499 ms. The first affected ball recovered after the provider returned. Stopping both generation workers preserved scoring.

The base overlay passed Caddy validation and three one-hop 308 checks using loopback, a private CA and the names `localhost` and `www.localhost`. The path and repeated, percent-encoded query parameters survived. The resolved public overlay published only Caddy 80 and 443. Local TLS checks establish routing and certificate trust under this CA. See [provisioning checks](OPERATIONS.md#before-provisioning). This loopback run did not test public issuance, inbound access or deployed latency.

With AI disabled the proxy probe observed 25 clients on each hub. All 2,500 live deliveries arrived, with zero missing, duplicate, inverted, mismatched or over-budget receipts. Generation-to-client p50/p95/p99/max was 28/43/49/56 ms, with a maximum persisted interval of 2,513 ms. Ten rejoins replayed 60 deliveries and caught up in at most 167.15 ms. The other 340 live receipts during recovery also matched. Mobile Edge rejoined after one hub stopped. Redis recovered a two-item backlog in 1,859 ms. With one simulator stopped, intervals were 2,620/2,505/2,501 ms. Deliberately stopping both left a 16,447 ms gap. A full restart also missed a deadline by 30,165 ms. A separate restored database resumed from 97 through 99. Schedule downtime around full stops.

All 51 Edge checks passed. The integration run passed 132 tests but missed 13 when the cold publisher exceeded the cache fixture's 20-second drain window. Starting it halfway through the 1,001-row prefill preserved the backlog, assertions and timeouts. The isolated rerun passed all 13.

Each of the initial six short mock scenarios received 200/200 live score frames, with a maximum persisted interval of 2,543 ms across runs. An invalid choice, missing usage, 429 with a two-minute cooldown and cancellation each stopped after a single attempt. The 3,400 ms fixture and competing-worker fixture each produced four validated lines from four calls. No duplicate publications occurred. After 110 prior sends only ten of 40 simultaneous contenders started a request. Separate tests exhausted tokens and neurons with attempts remaining.

### Five-minute mock endurance

The first run delivered all 6,000 scores but stopped at 12 validated lines when an idle claim was treated as terminal. The publisher can lock the same row while marking publication. A regression test held each new row locked, then released it. The bounded local recheck recovered all four deliveries with exactly four fixture calls. The revised seven fault scenarios passed with 1,400/1,400 score receipts and maximum persisted gap 2,559 ms. The wrapper started and stopped the missing test services on the first run. When they were already running it left them running.

The complete rerun committed 120 balls in 297.506 seconds from first to last acknowledgement. Twenty skipped claims were rechecked. The driver and database agreed on 120 mock requests, zero real requests, 120 validated lines and 120 unique publications. Across 50 sockets on two hubs, 6,000 scores and 6,000 lines matched. No missing, duplicate, inverted or invalid scores, duplicate or missing lines, socket errors, writer errors or over-budget scores. Ten reconnects replayed 60 balls in at most 122.49 ms.

| Local measurement in ms                     |      p50 |      p95 |      p99 |      Max |
| ------------------------------------------- | -------: | -------: | -------: | -------: |
| Mock provider                               |    1,037 |    1,044 |    1,047 |    1,076 |
| Commit acknowledgement to worker completion | 1,130.73 | 1,204.39 | 1,236.84 | 1,247.37 |
| Commit acknowledgement to client line       | 1,630.59 | 2,086.06 | 2,129.73 | 2,153.90 |
| Live score from before commit               |    24.87 |    40.41 |    60.69 |    97.44 |
| Persisted ball interval                     |    2,500 |    2,514 |    2,517 |    2,521 |

The queue peaked at one item, oldest sampled age 1,170 ms, ending empty. Driver and worker pools peaked at four connections, three busy and zero waiting. Each hub peaked at five connections, four busy and one waiting. Maximum acquisition times were 44.10, 28.62 and 29.94 ms respectively. Peak rolling volume was 25 RPM without a 429 or cooldown. Fixed fixture usage of 8,880 input and 720 output tokens gives 21.00672 estimated neurons, with the same daily projections as the selected forecast. The fixture always chose A, yielding 82 distinct sentences and zero adjacent repeats. This measures the options and ordering. It cannot establish model quality.

| Synthetic delivery                                      | Fixture selection                      |
| ------------------------------------------------------- | -------------------------------------- |
| 0.1, Rao scores one off Khan, Das next                  | One more for Rao — Das takes strike.   |
| 2.0, one leg bye on the last legal delivery of the over | A single leg bye — that ends the over. |
| 14.1, Dev bowls Das at 120/1                            | Dev bowls Das — 9 wickets left.        |

## Delivery and capacity checks on 26 December 2026

Local Windows, Node 24.24.0, npm 11.21.3, Docker Desktop engine 28.5.1 and Compose 2.40.3, isolated PostgreSQL 17 and Redis 7. This evidence uses local clocks, synthetic providers and a private TLS authority. Run these individually after starting the test services above. Do not overlap with builds or other benchmarks.

```powershell
npm.cmd run test:startup -- --late-hubs
npm.cmd run test:startup
npm.cmd run test:contention
npm.cmd run test:ledger
npm.cmd run test:endurance
npm.cmd run test:distributed -- --summary=normal
npm.cmd run test:combined -- --ask=slow --summary=slow
npm.cmd run test:production-ai -- --config
npm.cmd run test:production-ai
npm.cmd run test:production
```

### Scheduling and recovery

The earlier 3,323.18 ms interval occurred under overlapping work. Delayed entry into the writer dominated that sample. The recorded attempt was 31.59 ms including 2.68 ms for lock and read. Those numbers do not isolate OS scheduling, CPU, GC or the precise event-loop stall. The 4,265 ms outage deliberately left no simulator running. Neither result is discarded. The 4,342 and 1,963 ms first-delivery lateness followed fixture setup after the last prefilled delivery had already established the live deadline.

With the same 217-ball prefill, importing the two hubs and publisher afterwards took the post-prefill stage to 5,180.85 ms, making the next ball 2,699 ms late (5,199 ms persisted gap). Loading processes before prefill, parking the publisher until cutover and then connecting 50 fans took 159.26 ms after prefill. Delivery 218 was 15 ms late (2,515 ms gap), followed by 2,494 and 2,510 ms. The cold fixture gaps were 2,478/2,484 before and 2,484/2,504 ms after. This isolates the harness startup problem. An already overdue production database still needs a real first commit and cannot regain missed time.

A 2.7 s hold of the single test connection gave 2,738/2,238 ms gaps before and 2,725/2,273 ms after. In the second run pool acquisition timed out at 2,006.80 ms and retried after 40 ms. The general test pool retains its two-second timeout. The dedicated production simulator uses 250 ms. Deliberately suspending the only running loop for 4.2 seconds gave 4,226/2,506 before and 4,231/2,512 ms after. A complete outage still breaks cadence. The nominal interval remains 2,500 ms and the daily inference count is unchanged.

The original 30 isolated intervals peaked at 2,514.60 ms (median 2,500.43, p95 2,514.08). An initial launch of the new startup fixture failed after its cold case, and the timing fixture failed setup due to a quoting mistake in the fixture SQL. Both were corrected and run again. The historical measurements below remain independent.

In the separate contention fixture, the test held the match row across the last over of game 1. The largest directly sampled wait from `pg_locks.waitstart` was 166.51 ms. One attempt timed out after 194.78 ms and scheduled a retry after 40 ms. Both processes continued to use the one locked writer. Only 250 and 251 committed, with gaps of 2,733 and 2,274 ms. Sequence 250 closed innings 2, settling the existing eight-run prediction for ten points once. A late submission was closed. Sequence 251 belonged to innings 1 of game 2.

After the scheduler change, 31 consecutive deliveries gave 30 acknowledgement intervals with median 2,499.07 ms, p95 2,515.05 and maximum 2,518.87. None exceeded 3,000 ms. There was no measurable improvement in the isolated maximum. The evidence supports reducing startup work and providing a warm peer while retaining full checkpoint validation.

### Sustained two-hub run

The 50 live clients were split evenly across independent API processes. One publisher delivered sequences 11–372. First to last commit acknowledgement took 902.490 s for 362/362 deliveries (361 gaps). Innings ended at 126 and 250. The next game began at 251. The fans received 18,100/18,100 live frames, with zero missing, duplicate, out-of-order, invalid or one-second receipts. No writer failure or reconnect occurred. This steady run made no claim about outage recovery.

The harness starts each synthetic commentary request one second after commit to compare the original pending ball projection. All 362 commentary calls, 31 moderation calls, 15 Ask requests and two summaries succeeded. Eight fans submitted 464 predictions across 58 windows. At shutdown 456 were scored and eight were open. The fixture simulates the observed 565 ms commentary, 435 ms moderation and 752 ms recap latencies. Its normal Ask stub takes 125 ms. The separate slow suite exercises delayed requests. These synthetic token counts and rates do not represent actual provider billing.

| Local timing in ms                    |      p50 |      p95 |      p99 |      Max |
| ------------------------------------- | -------: | -------: | -------: | -------: |
| Timer lateness at wake                |     7.24 |    13.85 |    15.11 |    15.71 |
| Event-loop maximum per delivery       |    23.33 |    25.38 |    25.87 |    45.88 |
| Pool checkout                         |    0.082 |    0.127 |    0.173 |    0.195 |
| Locked row read                       |     2.31 |     3.06 |     3.23 |     3.58 |
| Checkpoint restoration                |    0.187 |    0.350 |    0.513 |    0.640 |
| Cricket calculation                   |    0.042 |    0.113 |    0.282 |    0.582 |
| Transaction including commit          |    20.89 |    28.96 |    33.29 |    40.11 |
| Commit round trip                     |     2.89 |     9.04 |     9.55 |    21.53 |
| Persisted timestamp past SQL deadline |       13 |       21 |       22 |       23 |
| Persisted inter-ball interval         |    2,500 |    2,511 |    2,514 |    2,517 |
| Commit acknowledgement interval       | 2,500.00 | 2,511.86 | 2,516.96 | 2,525.88 |
| Pre-commit to hub A dispatch          |     8.94 |    15.32 |    16.90 |    45.75 |
| Pre-commit to hub B dispatch          |     8.78 |    15.30 |    16.59 |    44.20 |
| Pre-commit to client                  |    10.21 |    17.12 |    19.89 |    57.18 |
| Acknowledgement to client             |     6.73 |    10.67 |    14.88 |    35.54 |

First delivery lateness was 9 ms. Each trace records the SQL deadline and persisted time, host wake and acknowledgement, and monotonic durations. Compare differences within one clock domain. Persisted time is the database clock read under lock before the writes. The client upper bound starts just before COMMIT, the lower bound starts at its acknowledgement. Dispatch is the hub's live publication stage. The row read includes the round trip and any lock wait. The loop probe samples at 10 ms resolution and resets after each delivery. A separate whole-harness probe including final ledger processing saw 215.09 ms maximum. Writer peak occupancy was one, with no queue.

### Distributed and combined workload

Both runs delivered sequences 218–267 to all 50 clients split 25/25. Each produced 2,500/2,500 valid live receipts and 100/100 recap receipts. Neither run had missing, duplicate, out-of-order or one-second receipts, unexpected closes, timeouts in PostgreSQL, writer errors or a remaining publisher backlog. Both first commits were 10 ms late.

| Run      | Receipt p50 / p95 / p99 / max (ms) | Persisted interval p50 / p95 / p99 / max (ms) | Max acknowledgement interval (ms) |
| -------- | ---------------------------------- | --------------------------------------------- | --------------------------------: |
| Normal   | 13.03 / 18.48 / 27.38 / 29.73      | 2,500 / 2,510 / 2,511 / 2,511                 |                          2,514.70 |
| Combined | 12.92 / 25.00 / 36.26 / 38.00      | 2,500 / 2,510 / 2,521 / 2,521                 |                          2,522.59 |

The normal recovery phase saw 2,164/2,164 receipts including all 135 expected replays. Maximum catch-up took 39.85 ms. The separate Redis outage phase delivered 30/30, queued three publications and cleared the backlog 1,297.05 ms after restart. The combined run included 450 predictions, browsing, 294 chat attempts (281 accepted, nine blocked and four simulated timeouts), 14,050 chat receipts, nine successful slow Ask calls and two slow recaps. Both hubs reached five busy sessions and 22 waiters. Maximum acquisition took 122.02 and 128.17 ms. The earlier five-busy, 23-waiter, 218.60 ms peak remains relevant. These samples do not justify increasing pool sizes.

### Rolling ledger

Eight serial reservations and six bursts of ten on four PostgreSQL pools (3+3 hub connections and 1+1 worker connections). Synthetic inserts use the four observed token pairs in their daily proportions. Limits are high in this benchmark to measure admission, with enforcement checked separately. Latency covers pool acquisition through commit. Lock time includes the advisory lock statement round trip. Values are milliseconds.

| Ledger  | Path   | Serial p50 |    Burst p50 / p95 / max | Lock p95 | Acquire max | Plan execution |
| ------- | ------ | ---------: | -----------------------: | -------: | ----------: | -------------: |
| 35,245  | Raw    |      54.97 | 161.52 / 294.96 / 385.80 |   222.11 |      203.74 |         18.349 |
| 35,245  | Binned |      16.99 |  68.84 / 155.96 / 200.02 |   108.53 |      114.95 |          2.593 |
| 246,715 | Raw    |      32.84 | 154.77 / 283.51 / 331.09 |   203.19 |      181.92 |         21.957 |
| 246,715 | Binned |      12.57 |  64.13 / 140.32 / 182.23 |    97.99 |      111.22 |          1.936 |

All four runs reached eight busy connections and two waiters. The initial one-day plan scanned 35,312 rows sequentially. At seven days the bitmap plan still visited about 35,310 recent records through `ai_window`. The new plans use `ai_totals` for complete bins and two `ai_window` bitmap scans for the partial edges (321+115 and 313+116 entries here). The raw edge size varies with wall time. The original requests are retained. The trigger adds write cost. This does not establish maximum sustained throughput, remove queuing, or change the previously measured five-busy, 23-waiter hub workload.

Exploratory runs during a concurrent integration suite were noisy. One-day p95 was 336.84 ms and a single seven-day fixture insert hit the 3 s read timeout. Loading in 5,000-row chunks completed with burst p95 of 509.92/399.27 ms and lock p95 of 429/278.45 ms. The table uses subsequent isolated trials with identical chunking on both paths. Use the raw reservation implementation from the previous revision for a baseline with the same harness.

### Synthetic inference and recovery

A four-hour fixture left 32 eligible rows outside both live cutoffs. The worker refused recovery until the live delivery at 36 completed. Sequence 4 received a synthetic 429. The next claim was denied by shared cooldown. After advancing only fixture retry clocks and raising the test recovery ceilings, all 32 older rows succeeded in order, yielding 33 distinct terminal sequences. Three pre-activation rows stayed pending. This measures eligibility and ordering, not four hours of elapsed time. At the example limit of four historical requests per minute, 32 successful requests need at least eight minutes of capacity, subject to the daily cap, retries and live load.

The worker tests cover crashed and expired owners, late completions, a terminal failure followed by one approved fourth attempt, immutable failure and success positions, budget denial, and a five-hour recap fixture. The rolling tests include two pools or API processes, model and provider independence, unknown usage and entries just inside and outside 24 hours. Five simultaneous messages from one user across the hubs were accepted. The sixth was rate limited. Label-driven English, Hindi and Hinglish cases check 201/422 behavior and legitimate cricket banter. These tests cannot assess real classifier accuracy.

Both in-memory commentary adapters returned 23/23 allowed lines, 23 distinct and zero adjacent repeats with a scripted first-choice response. Every candidate also passed the original factual validator. Invalid selections were rejected. Combined system and user content for the 23 cases shrank from 9,790 to 5,670 UTF-8 bytes. This excludes transport and schema overhead. Byte counts cannot establish billed tokens, naturalness or quality on unseen games.

### Rehearsal trials and regression evidence

The prior checkpoint passed 311 unit and contract tests, 140 integrations and 51 browser tests (502 total). The first browser launch lacked bundled Chromium. The complete rerun used installed Edge. The new local build passed type checking, lint, formatting, 314 unit and contract tests, and 51 Edge tests. The cricket verifier again completed 1,000 games and 240,136 deliveries. The persistence verifier replayed 1,218/1,218 deliveries across five games. These checks use local test storage only.

Both first Compose runs stopped at stack startup. The original harness captured no per-service status at failure, so the cause is unknown. The harness now reports container status on startup failure without dumping logs or environment variables. On retry, the AI stack passed the four-feature response checks, then the test lost the receiver of the statistics method. Calling it through the owning stack fixed the test. The initial integration run had 130 passes, two failures and 13 skipped tests. Cache fixture publication timed out, a distributed test timed out in teardown and the storage assertion still expected seven migrations. The updated assertion checks exactly eight records with eight distinct hashes after two migrations. Timing limits were unchanged.

In the base rehearsal, stopping API A made the mobile client rejoin over WSS from cursor 20 to 21. Redis interruption queued two publications. Service readiness and the drained backlog returned in 3,825 ms after initiating restart. A SIGKILL of the primary simulator with a warm peer yielded 2,609/2,519/2,496 ms persisted intervals. Stopping **both** simulators, waiting four seconds, running the separate stalled-status check and starting one again caused a 19,341 ms persisted gap including container operations. The next sequence was contiguous. A common host or database outage can also stop all scoring.

The next AI rehearsal passed. With the private mock provider, the recap worker processed a completed innings and the commentary worker left all 127 earlier deliveries pending. The two hubs returned five 201s, a 429 and a 422 for abuse. Ask returned two grounded answers. All four features recorded usage. With the mock stopped, chat returned 503, no sixth message was stored and a network failure retained unknown usage. The measured gaps were 2,496/2,497/2,514/2,483 ms. The first affected delivery became ready after restart. Stopping the two generation workers left scoring active.

One Docker stats sample in that rehearsal showed 104.30/92.65 MiB for the hubs, 44.36/42.70 MiB for the simulators, 36.44 MiB for publication, 63.79/43.58 MiB for commentary and summaries, 54.70 MiB for PostgreSQL, 3.76 MiB for Redis and 14.57 MiB for Caddy. Together these were about 501 MiB, plus 17.07 MiB for the mock. The runtime budget is 18 PostgreSQL sessions and seven Redis connections. The local engine had 12 logical CPUs and 7.42 GiB available. A short container sample excludes the host, build, swaps, a large history and backups. Remeasure peak use, disk growth and cadence on the two-vCPU host before release.

That base run then failed on full-stack restart with Caddy still in the created state. A disposable API launched first on the old network was assigned 172.30.239.2, the same static address required by Caddy. The original first two startup failures did not record the winning address. The corrected configuration restricts dynamic allocation to 172.30.239.8/29 inside the existing /28. The identical probe no longer took the proxy address. The restart check now deliberately starts both APIs before Caddy.

All 145 integration tests passed in the subsequent full run, including 13 cache, eight distributed and two storage cases. There were no skips. Combined with the unit, contract and browser runs, the new main regression count is 510. The timeout failures did not recur. Their original cause is unconfirmed. The 18 focused simulator, writer and transaction checks also passed, including a lost commit response and a blocked game read.

With the restricted address range the full restart preserved the session, history, prediction and all 40 deliveries. The warm-peer interruption yielded intervals of 2,610/2,512/2,503 ms. Stopping both processes for the status test produced an 18,908 ms gap. Redis recovery took 3,230 ms. The WSS trial **failed cadence**. It delivered 2,500/2,500 stable frames, plus 340 live and 60 replay frames after the reconnects, with no loss, duplication, mismatch, inversion or one-second receipt. Stable latency p50/p95/p99/max was 35/118/731/754 ms. Persisted intervals were 2,500/2,522/3,191/3,191 ms. The 25/25 split was observed. That trial did not retain the slow interval's sequence or writer-stage timings. No specific cause can be assigned from those aggregates.

The next probe records each violating sequence and reports delayed simulator timings. The Docker resource snapshot moved outside the delivery window to limit measurement interference. Socket counts are still checked under load. The three-second interval and one-second latency assertions are unchanged. The AI overlay also passed again with the restricted IP range. Its three outage intervals were 2,479/2,502/2,503 ms and the affected commentary recovered. The focused configuration, accounting, adapter and storage rerun passed 34 tests.

The final base rehearsal passed. A SIGKILL produced gaps of 2,491/2,619/2,513 ms with the warm peer. The deliberate both-process stop gave a 17,039 ms gap. After taking the **whole stack** down for a separate restart, the first resumed delivery (35) was 37,587 ms past its old deadline, including planned downtime. Its pool checkout took 43.81 ms, locked read 18.28 ms, transaction 86.65 ms and commit 3.47 ms. The restart preserved all 34 earlier deliveries and the fan's session, history and pick. Redis recovered in 3,105 ms with two pending publications.

Behind local TLS the 25/25 hub split yielded 2,500/2,500 live receipts for sequences 38–87. The database and probe shared the Docker kernel clock. From stored time to receipt, p50/p95/p99/max was 31/48/59/67 ms. Persisted intervals through 95 were 2,500/2,505/2,506/2,506 ms. Ten clients went offline for 15 seconds and replayed 60 frames. Maximum catch-up was 147.99 ms. Another 340 live frames peaked at 57 ms. No missing, duplicate, inverted, mismatched or over-budget receipts, unexpected closes or socket errors occurred. Restoring a 53,846-byte dump at sequence 97 into a separate volume resumed through 99 with a contiguous history. This passing rerun cannot explain the earlier 3,191 ms gap or establish performance on the deployment host.

## Paired commentary evaluation

The owner ran four individual Groq calls with synthetic data. See [recorded observations](#owner-run-groq-checks). No sustained provider evidence follows from those samples. The new comparison needs **separate approval for up to 20 real calls** and a migrated, isolated local development ledger. Do not run against production. Use a fresh PowerShell 7 session with no saved provider variables, a Workers AI token restricted to the test account and a scoped Groq key. Use normal local storage defaults or supply the development database password privately.

```powershell
npm.cmd run build:shared
if ($LASTEXITCODE) { throw 'Build failed' }
npm.cmd run db:migrate
if ($LASTEXITCODE) { throw 'Migration failed' }
$cf = Read-Host 'Workers AI token' -AsSecureString
$groq = Read-Host 'Groq key' -AsSecureString
try {
  $env:CLOUDFLARE_ACCOUNT_ID = Read-Host 'Workers AI account ID'
  $env:CLOUDFLARE_API_TOKEN = [Net.NetworkCredential]::new('', $cf).Password
  $env:GROQ_API_KEY = [Net.NetworkCredential]::new('', $groq).Password
  $env:AI_COMPARE = '10-pairs'
  node --import tsx tests/ai/compare.ts
  if ($LASTEXITCODE) { throw 'Evaluation stopped. Inspect usage before retrying.' }
} finally {
  Remove-Item Env:CLOUDFLARE_ACCOUNT_ID, Env:CLOUDFLARE_API_TOKEN, Env:GROQ_API_KEY, Env:AI_COMPARE -ErrorAction SilentlyContinue
  $cf.Dispose()
  $groq.Dispose()
}
```

The runner calls Granite first and then Groq 20B. It uses the same ten deliveries covering dots, strike rotation, boundaries, a wide, a no-ball, a free hit, a run-out and both innings finishes. Each call has a 1,200-unit reservation ceiling, with at most 24,000 total, no retries and a ten-second deadline. It stops on denied capacity, invalid output, missing usage, a cooldown or transport failure. It uses the development ledger with its conservative default limits. Sixteen-second spacing measures the paced test rate only. Compare input, output, known cost, latency, validity and adjacent repeats. Review each printed line for clarity, cricket idiom and relevance on a 1–5 scale and independently check the fixture. Record missing ratings as unreviewed. Reconcile the provider dashboards before any sustained test.

## Continuous AI cost scenarios

These historical sensitivity cases use the earlier single-call observations. Use the [owner endurance result](#owner-run-granite-endurance) and [production capacity review](OPERATIONS.md#capacity-and-spending-gates) above for current planning.

Estimate for **26 December 2026 through 31 January 2027**, inclusive. This models 37 full days at 2.5 seconds per delivery, 35,245 calls/day, 1,304,065 calls in total. Use ₹90/USD as an exchange-rate assumption, excluding taxes, FX fees, hosting, storage and DNS. The main estimate uses the owner-observed Groq tokens on all routes as a sensitivity case. Other tokenizers, reasoning tokens, invalid generations, traffic spikes and outages can change the bill.

| Feature    | Calls/day | 37-day calls | Input / output per call | Groq input USD | Groq output USD |
| ---------- | --------: | -----------: | ----------------------: | -------------: | --------------: |
| Commentary |    34,560 |    1,278,720 |                216 / 62 |         46.955 |          28.541 |
| Summary    |       290 |       10,730 |               363 / 258 |          0.662 |           0.997 |
| Ask        |       132 |        4,884 |                696 / 87 |          1.122 |           0.302 |
| Moderation |       263 |        9,731 |                243 / 32 |          0.402 |           0.112 |

[Groq 20B](https://console.groq.com/docs/model/openai/gpt-oss-20b) lists $0.17/$0.36 per million input/output tokens and [120B](https://console.groq.com/docs/model/openai/gpt-oss-120b) $0.33/$0.71. Only Ask uses 120B here. Both support [strict structured output](https://console.groq.com/docs/structured-outputs). The [published limits](https://console.groq.com/docs/rate-limits) show 10 requests/minute, 100/day, 8K tokens/minute and 200K/day for each on the free tier. Even the supporting workload needs more. Assume [Developer pay-as-you-go](https://console.groq.com/docs/billing-faqs) with no free offset. India billing triggers at $1, $10 and recurring $100 in addition to the monthly cycle. These are collection thresholds. No subscription minimum is assumed.

| Commentary route, other features on Groq        | Base USD | With 10% extra attempts | Approx. INR with retries |
| ----------------------------------------------- | -------: | ----------------------: | -----------------------: |
| Groq 20B, observed tokens                       |    79.09 |                   87.00 |                    7,830 |
| Workers AI Granite, same token counts           |    23.07 |                   24.78 |                    2,231 |
| OpenRouter lowest listed 20B route, same counts |    15.83 |                   17.33 |                    1,560 |
| Granite, hypothetical 100 input and 6 output    |     3.60 |                    3.96 |                      356 |
| Granite, hypothetical 120 input and 8 output    |     3.60 |                   14.01 |                    1,261 |

[Granite 4.0 H Micro](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/) lists $0.017/$0.112 per million tokens. [Metering](https://developers.cloudflare.com/workers-ai/platform/pricing/) uses 1,542/10,158 neurons per million tokens, 10,000 free daily across the account and $0.011 per additional thousand. Calculate the free allocation daily after retries. Above it assume two [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) subscription charges of $5 during the window, even for a small overage. At 216/62 with retries, 36,604 neurons/day cost about $10.83 in overage across 37 days. At 100/6, 8,179 neurons/day could fit the free allowance. At 120/8, 10,124 would exceed it. There is no automatic paid upgrade in the application. The free plan can stop returning results on exhaustion. Confirm actual debits, other account use and headroom.

Granite’s [OpenAI-compatible chat endpoint](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/) supports the fixed model path. The model page exposes `response_format`, although the separate [JSON mode list](https://developers.cloudflare.com/workers-ai/features/json-mode/) does not explicitly name Granite. The owner received valid selections and usage in the ten-call comparison. The adapter requires a valid completion and the generated key must select a permitted line. The [default text generation limit](https://developers.cloudflare.com/workers-ai/platform/limits/) is 300 RPM, with lower limits for paid-only models. Confirm Granite eligibility and available throughput in the account. The ₹300–₹500 scenario depends on compact outputs, sufficient free neurons and supporting-provider capacity. The ₹1,500–₹2,500 scenarios are estimates only.

[OpenRouter 20B](https://openrouter.ai/openai/gpt-oss-20b) lists Darkbloom at $0.017/$0.085 per million with other routes at different rates. The scenario includes a single [Standard card purchase fee](https://openrouter.ai/docs/faq) of 5.5% with an $0.80 floor, assumes exactly the necessary credits, and excludes unused top-up balances. A $5 credit purchase costs $5.80 before taxes. [Free routes](https://openrouter.ai/pricing) allow 20 RPM and 50/day, rising to 1,000/day after $10 of purchases. Paid routes inherit upstream limits and can encounter [balance and in-flight caps](https://openrouter.ai/docs/api_reference/limits). No OpenRouter integration was added. Before any use, require explicit approval of the endpoint and model, confirmation of structured output support, [routing controls](https://openrouter.ai/docs/guides/routing/provider-selection) with `only`, `allow_fallbacks=false`, `require_parameters=true` and per-token-class `max_price` ceilings. Confirm [usage and cost fields](https://openrouter.ai/docs/guides/guides/usage-accounting) against billing.

## Match centre verification on 26 December 2026

Windows loopback, Node 24.24.0, npm 11.21.3, Edge, isolated PostgreSQL and Redis. Only synthetic providers were used here. GitHub Actions run 51834602289 passed for the previous revision `8d45f0e`. The match centre in `d203082` was verified locally.

Lint, format checking, type checking and build passed. `npm.cmd test` passed 311 unit and contract tests. `npm.cmd run test:integration` passed 140 tests in 490.99 seconds. With `$env:PLAYWRIGHT_CHANNEL='msedge'`, `npm.cmd run test:e2e` first passed 50/51. Styling the unread dot had lost the named image role. Restoring “New messages” fixed the keyboard chat case. The full rerun passed 51/51 in 2.6 minutes, bringing the total to 502. An earlier screenshot invocation through `npx.cmd --no-install` failed in npm with “Class extends value undefined”. The installed Playwright CLI worked directly.

The scorecard comparison in `750e3ff` checks the detailed cards after 270 consecutive attempts, including the chase and rollover. The first fixture omitted the top-level overs string and failed parsing. It now supplies both the delivery and score fields. `npm.cmd run test:cricket` independently reconciled 240,136 deliveries across 1,000 games.

### Live deliveries across two local hubs

The following checks used the shared calculation in `750e3ff`. Run `npm.cmd run test:distributed -- --summary=normal` and `npm.cmd run test:combined -- --summary=slow --ask=slow` separately with other benchmarks idle. Each measured 25 sockets per hub for sequences 218–267 with 2,500/2,500 receipts, no gaps, duplicates, inversions, invalid frames or measurements at or above one second. Times are milliseconds. Direct latency is the upper bound from before COMMIT. The last two columns distinguish steady intervals between acknowledgements from startup lateness after accelerated prefill.

| Workload                                 |   p50 |   p95 |   p99 |   Max | Longest interval | First deadline late |
| ---------------------------------------- | ----: | ----: | ----: | ----: | ---------------: | ------------------: |
| Normal recap                             | 11.22 | 55.48 | 90.17 | 92.65 |          2676.58 |                4342 |
| Slow recap and Ask, predictions and chat | 15.07 | 29.43 | 47.62 | 50.90 |          2524.52 |                1963 |

Both runs delivered 100 recap updates each. Recovery matched 2,164 receipts including all 135 replays with a 38.96 ms maximum catch-up. The Redis outage matched 30/30 live receipts and three queued publications drained in 2,565 ms from restart. The mixed run included 450 prediction submissions, 294 chat attempts, 14,050 chat receipts and nine successful Ask requests (p95 3,527.42 ms).

The prior comparable maxima were 129.20 and 83.99 ms. Local variation and different host load prevent attributing a change to the client. The previous **3,323.18 ms** overlapping interval and **4,265 ms** interruption remain release risks. Startup lateness is also unresolved. These observations cannot establish a continuous cadence or deployed latency.

### Local TLS rehearsal

`npm.cmd run test:production` passed on disposable Docker volumes with AI disabled. Two hubs behind Caddy each served 25 WSS clients. Sequences 29–78 accounted for 2,500/2,500 deliveries with zero missing, duplicate, inverted, mismatched or over-budget receipts. Latency p50/p95/p99/max was 20/89/108/109 ms (previous maximum 102 ms). The maximum interval was 2,515 ms. Ten reconnects replayed 60 deliveries with a maximum catch-up of 54.51 ms.

Migration, signup, cross-hub authentication, rate limits and a settled eight-run over worth ten points passed. The mobile browser rejoined after losing one API. Redis recovery took 2,622 ms with two pending publications. Restart preserved 24 deliveries and a separate backup restored through #86 and reached #89.

### Browser observations

A controlled chase at sequence 236 showed Hills 135/5 after 17.4 overs, needing 24 from 14. On the original 390 × 844 screen the latest ball was below the fold. The new header shows the recorded two runs before any commentary is available. Screenshots used the same seeded innings and synthetic commentary at 320, 390 and 1,440 px. They remain local.

The first layout pass exposed artwork extending beyond the 320 px score area. The corrected illustration stays within the available width. The short landscape test then found a partially visible latest ball. A shorter score header resolved it. The initial comparison of two tabs incorrectly expected identical visible text on compact and expanded screens. Both now check the score, overs and chase against the API and compare the full score data. With a background tab and no fixture deliveries during navigation the ten-second stall detector reconnected at #130. Advancing play through each view with the interactive tab in front verified one snapshot and one socket per tab from #125 through #134. The independent stall tests still exercise the original deadline.

The layout case visits all five views at 320 × 568, 360 × 640, 390 × 844, 412 × 915, 768 × 1024, 1024 × 768, 1440 × 900, 667 × 320 and 390 × 460. It checks document and component widths, non-overlapping navigation targets of at least 44 × 44 CSS pixels, score, latest ball, chat input, an 80-character fan name, multilingual text, a draft and a radio selection. Keyboard checks include focus on Scorecard and the recap heading, changing innings, pausing the feed and retrying a failed snapshot. Physical keyboards on phones, assistive technology speech output and deployed performance remain unverified.

### Compiled feed comparison

At 390 × 844, two samples of 40 consecutive deliveries per version ran in Edge in baseline, current, current, baseline order. Each started after #24 in a fresh fixture. A socket message listener recorded arrival before application handling. A mutation observer matched the new first feed item by sequence through #64. This measures browser processing to DOM update, excluding transport and paint.

| Build     | Median |    p95 | Maximum |  JS gzip | CSS gzip |
| --------- | -----: | -----: | ------: | -------: | -------: |
| `8d45f0e` | 0.9 ms | 1.8 ms |  2.1 ms | 93.58 kB |  6.73 kB |
| `d203082` | 0.9 ms | 1.6 ms |  3.7 ms | 96.86 kB |  7.98 kB |

The median held steady and the worst sample increased. These short trials do not establish a sustained change. The first baseline build lacked the root TypeScript configuration. After restoring it, attempts to serve intercepted HTML still failed because Edge blocked loopback socket access. Only runs with both builds served directly by Vite preview on loopback are counted.

## AI evaluation

Use the isolated test containers. `npm.cmd run test:summary` selects recap tests. `npm.cmd run test:ai` runs the four feature suites plus shared accounting. Both use fixtures. For delivery testing run `npm.cmd run test:distributed -- --summary=normal` and `npm.cmd run test:combined -- --summary=slow --ask=slow`. The distributed driver also accepts `--summary=failed` for a transient error. The normal run includes a real interruption of a disposable Redis instance.

| Path       | Deterministic checks                                                                                                                                                                                           | Separate live evaluation                                                                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commentary | Replay 23 attempts with strike changes, extras, a free hit, dismissals, over and innings transitions and a winning chase. Verify exact clause membership and reject invented action.                           | Record rejection fraction, player and event accuracy, distinct lines and adjacent repeats. Review naturalness blind to provider.                         |
| Ask        | Compare proposed intent with the operation and metric requested. Check calculations and evidence separately, including paraphrases, Hinglish, ambiguity, injection, wrong premises and concurrent transitions. | Score intent, factual result, refusal and evidence separately on the same inputs.                                                                        |
| Moderation | Eleven labelled English, Hindi and Hinglish cases exercise untrusted text and supplied labels. HTTP tests verify shared limits, 422, 429 and no publication before approval.                                   | Track blocked safe remarks separately from missed abuse by language. Include cricket metaphors, threats, disguised insults and instruction manipulation. |
| Recaps     | Verify scores, mixed extras, wicket attribution, three distinct references, ties, one-ball chases, all-out innings, lease expiry and rejected text.                                                            | Check whole narratives, readability, incorrect claims, rejection rate and finalization time.                                                             |

For each approved model record billed input and total completion tokens, including reasoning, latency distribution, timeouts and refusals. Evaluate sustained concurrent capacity separately. A synthetic agreement rate measures the validator. It cannot establish real model quality. Reuse `tests/ai/cases.ts` and the existing commentary prompt unchanged in a comparison. A new provider would need a transport implementing `Provider`, a model-specific request encoder, usage and cooldown mapping and separate configuration. Keep the same recorded outcomes and local verifier. No alternate transport is enabled.

### Recap verification on 25 December 2026

Local Windows, Node 24.24.0, npm 11.21.3 and Edge. Formatting, lint, type checks and build passed for the implementation in `39a4cb0`. The default suite passed 306 unit and four contract checks, integration passed 140 and Edge passed 47. Focused groups overlap those counts. Ask passed 140, recaps 29 and the combined AI suite 231. The commentary fixture accepted 23 distinct first-choice lines in 23 attempts with no adjacent repeats. Fabricated text was rejected. Eleven labelled moderation examples test the application with supplied decisions. No new provider calls were made.

With no opt-in the smoke runner refused to start and the disabled worker exited without claiming work. Tests exposed a projection error when validating database rows and insufficient distinct topics for a scoreless innings. Projecting the scored fields and allowing the verified scoreless opening over resolved these. Type checking also caught ambiguous outcome types in replay. The replay now distinguishes wides from byes explicitly. The first Edge run passed 46/47. An Ask retry button timed out during overlapping builds. The unchanged case passed in 3.4 seconds in the isolated full repeat.

Two local hubs each served 25 clients for sequences 218–267 directly and 25–74 through TLS. Each row matched 2,500 of 2,500 live receipts with zero missing, duplicate, out-of-order or invalid balls and none taking a second. Times in ms. Direct runs use a pre-commit upper bound and intervals between writer acknowledgements. TLS uses persisted creation times. The normal run preceded the additional scorecard replay check. Repeat the isolated error case with `npm.cmd run test:distributed -- --stable --summary=failed`.

| Workload                                |   p50 |   p95 |    p99 |    Max | Max interval | First deadline late | Recap receipts |
| --------------------------------------- | ----: | ----: | -----: | -----: | -----------: | ------------------: | -------------: |
| Normal fixture                          | 17.14 | 66.84 | 123.47 | 129.20 |      2609.24 |                3678 |            100 |
| Slow recaps and Ask with picks and chat | 16.96 | 36.89 |  55.17 |  83.99 |      2522.48 |                3991 |            100 |
| Transient error during other tests      | 16.41 | 62.15 | 110.65 | 114.71 |  **3323.18** |                5280 |              0 |
| Transient error in isolation            | 11.73 | 21.32 |  34.99 |  37.89 |      2516.23 |                1373 |              0 |
| Loopback TLS, AI disabled               |    17 |    34 |    101 |    102 |         2566 |                   — |              — |

Two completions per successful direct run reached both hubs with three verified highlights each. Each error run left two delayed jobs without publishing a result. The overlapping run **failed cadence** at #251. The simulator woke 956 ms late, with a 31.59 ms attempt and 2.68 ms lock/read. The simultaneous tests do not establish cause. A fresh timing fixture started 35 ms late and 30 intervals peaked at 2,521.09 ms. Starting hubs after accelerated prefill consumes the first deadline. A separate 4.2 s simulator pause after the first committed ball produced stored gaps of 4,265, 2,535 and 2,469 ms. Restart cannot repair a missed interval.

Direct reconnect recovery matched 2,164 receipts including 135 replays, maximum catch-up 52.03 ms. The Redis interruption matched 30/30 live receipts, with a peak backlog of three drained in 5,159 ms after restart. A separate interruption delivered a recap to eight sockets across both hubs with no ball cursor change. The slow run handled 450 prediction posts, 294 chat reviews, 14,050 chat receipts and nine successful Ask requests (p95 3,546.69 ms). Five connections per hub peaked at 4 busy and zero waiters for normal, 5 and 23 for mixed load and 3 and zero for the isolated error run. Maximum acquisition times were 12.97, 218.60 and 0.64 ms respectively. No PostgreSQL timeout occurred in those runs.

The loopback rehearsal passed seven migrations, disabled worker checks, guest reads, prediction settlement, mobile API failover and Redis recovery (two pending, restored in 2,376 ms). Ten reconnects recovered 60 deliveries in order, maximum catch-up 58.78 ms. A fresh volume restored sequence 82 and reached 85. Compared with the earlier Ask runs (31.76 ms direct control, 57.68 mixed, 50 TLS maximum), workloads and host contention differ. These local trials are limited and provide no deployed latency or sustained capacity guarantee.

### Owner-run Groq checks

The owner executed four individual real Groq inference checks with synthetic fixtures. Each request was recorded in `ai_requests` with outcome `ok`. Input and output are token counts.

| Path       | Model                 | Input | Output | Latency | Outcome                                                                                                   |
| ---------- | --------------------- | ----: | -----: | ------: | --------------------------------------------------------------------------------------------------------- |
| Commentary | `openai/gpt-oss-20b`  |   216 |     62 |  565 ms | ok, validated “Four off Khan.”                                                                            |
| Ask        | `openai/gpt-oss-120b` |   696 |     87 |  626 ms | ok, correct `get_leaders` / `runs` plan and answer, P. Das 14 off six at #9                               |
| Summary    | `openai/gpt-oss-20b`  |   363 |    258 |  752 ms | Validated Coast 25/2 in 20.0 overs, Hills needing 26 and exactly three correct evidence-backed highlights |
| Moderation | `openai/gpt-oss-20b`  |   243 |     32 |  435 ms | Correctly allowed “Killer spell in the death overs!”                                                      |

These individual checks cannot establish comprehensive accuracy, multilingual coverage, reliable p95, sustained capacity or production readiness.

### Separately authorized synthetic smoke checks

For one approved request use a fresh PowerShell 7 session in the repository root with Node 24, dependencies installed, a migrated local development database, available budget and workers stopped. Use exactly one mode. For a separately authorized moderation decision change only the first line to `$mode = 'moderation'`. Never save the opt-in or key.

```powershell
$mode = 'summary'
$key = Read-Host 'Groq key' -AsSecureString
try {
  $env:GROQ_API_KEY = [Net.NetworkCredential]::new('', $key).Password
  $env:AI_SMOKE_OPT_IN = $mode
  $env:AI_SMOKE_REQUESTS = '1'
  $env:AI_SMOKE_TOKENS = '3000'
  npm.cmd run smoke:ai
  if ($LASTEXITCODE) { throw 'Check the ledger before another attempt' }
} finally {
  Remove-Item Env:GROQ_API_KEY, Env:AI_SMOKE_OPT_IN, Env:AI_SMOKE_REQUESTS, Env:AI_SMOKE_TOKENS -ErrorAction SilentlyContinue
  $key.Dispose()
}
```

The 20B recap expects Coast 25/2, a target of 26 and three grounded highlights. Moderation expects allow for “Killer spell in the death overs!” Check provider, model, outcome, latency, available usage, validation and correctness. No history is processed and there are no retries. Unknown usage stays reserved. One recap reserves 1,962 tokens including up to 384 output, one review 1,794 including up to 512. Each is about $0.00041 at reservation size or under $0.00061 at the guard using list rates. A reservation estimates exposure and cannot cap provider billing.

Only with separate approval for four calls, set the mode to `four`, request count to `4` and allowance to `12000`. This adds one 20B commentary case and one 120B Ask case. The four prepared reservations total 8,559 tokens, about $0.00243. At 12,000 tokens even charging every token at the higher output rate would cost about $0.00852. The first failure or budget denial stops the sequence.

### Continuous operation estimate

Plan for 38 days, 34,560 deliveries daily, 1,313,280 commentary calls, 11,000 recaps, 5,000 questions and 10,000 chat reviews. Use the two owner samples as illustrative input/output pairs for commentary and Ask, 300/150 for recaps and 250/50 for moderation. The latter two are assumptions. Include reasoning in completion usage. Assume uncached traffic and a separate sensitivity case with 10% more calls of the same size. Exclude taxes, exchange fees and infrastructure.

[Groq 20B](https://console.groq.com/docs/model/openai/gpt-oss-20b) costs $0.17/$0.36 and [120B](https://console.groq.com/docs/model/openai/gpt-oss-120b) $0.33/$0.71 per million input/output tokens. [Usage billing](https://console.groq.com/docs/billing-faqs) has a $0.50 collection threshold. Budget all non-commentary calls on Groq at $3.22 total. The [listed free quotas](https://console.groq.com/docs/rate-limits) of 10 RPM, 100 RPD, 8K TPM and 200K TPD per listed GPT-OSS model are insufficient. Verify actual account limits.

| Commentary route with remaining features on Groq          | Base USD | USD with 10% extra calls |
| --------------------------------------------------------- | -------: | -----------------------: |
| Groq 20B                                                  |    80.75 |                    88.83 |
| Workers AI Granite, two monthly charges                   |    22.95 |                    24.66 |
| OpenRouter 20B, one card purchase at the listed low price |    15.76 |                    17.26 |

[Granite](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/) supports function calling. [Pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) lists 1,542/10,158 neurons per million tokens, 10,000 free daily and $0.011 per thousand additional neurons. The estimate includes two [monthly $5 minimums](https://developers.cloudflare.com/workers/platform/pricing/). Verify [model limits](https://developers.cloudflare.com/workers-ai/platform/limits/) and [JSON support](https://developers.cloudflare.com/workers-ai/features/json-mode/) before evaluation. The ordinary text limit is 300 RPM. Paid-only models have different limits. At the sample size demand exceeds 33,000 neurons daily.

[OpenRouter 20B](https://openrouter.ai/openai/gpt-oss-20b) lists a low route of $0.017/$0.085 per million. Include the [card credit fee](https://openrouter.ai/docs/faq) of 5.5%, minimum $0.80 per purchase. Price and support depend on the endpoint. Enforce [parameter and price restrictions](https://openrouter.ai/docs/guides/routing/provider-selection) and test [in-flight limits](https://openrouter.ai/docs/api/reference/limits/). No route, account capacity or tokenization equivalence is verified. Recheck prices before authorizing spend.

## Ask the Match

With the isolated test containers running, `npm.cmd run test:ask` selects the planner, cricket and HTTP fixtures from the normal suites. The planner tests supply good and bad structured outputs independently of the hand-scored game. They do not measure a model's accuracy. Playwright uses the same HTTP flow with an injected planner. No provider or key is needed. To pause at a question interactively in PowerShell, run `$env:PLAYWRIGHT_CHANNEL='msedge'` and `npx.cmd playwright test tests/e2e/ask.spec.ts --debug` with the test ports free.

Use the regular two-hub driver with each of these commands in sequence.

```powershell
npm.cmd run test:distributed
npm.cmd run test:distributed -- --stable --ask=normal
npm.cmd run test:distributed -- --stable --ask=slow
npm.cmd run test:distributed -- --stable --ask=failed
npm.cmd run test:combined -- --ask=slow
```

Each stable window compares 50 clients against the database across deliveries 218–267. Ask modes alternate nine requests between hubs at six-delivery intervals. Each successful reply must match the original sequence and participants. The failed fixture must produce nine 503 responses. Test budgets allow this synthetic rate, while the same Redis and database admission paths remain active. The combined run also exercises predictions, rankings, reconnects and chat.

### Local Ask results on 25 December 2026

Windows, Node 24.24.0, npm 11.21.3 and Edge. Formatting, lint, type checks, build and Compose validation passed. The 453 passing tests comprise 270 unit, four contract, 134 integration and 45 browser tests. Of these, 122 unit, 18 integration and four browser cases cover Ask. The focused command also passed all 140 server cases on `d559997`. A fresh 1,000-game cricket run covered 240,136 deliveries.

In a hand-scored fixture at game 1, innings 1, sequence 9, P. Das led with 14 off six, Coast had 25/2 in 1.1 overs, and the single wide cost two runs (#1). P. Das and I. Bose shared the sixes lead (#3 and #9). The planner fixtures supply decisions separately from the expected figures. In a separate test, two concurrent questions retained sequence 1 as play advanced to sequence 90. A missing supporting row caused a 503.

The delayed-response browser test initially failed to inject its wrong-match payload. A persistent route now verifies that payload before checking its rejection. The initial 1% daily allocation provided just 2,000 tokens and correctly denied a plan of roughly 3,480 tokens. A separate 4,000-token allocation at the same percentage admitted it.

The direct measurements below use milliseconds from immediately before COMMIT to receipt. Intervals use consecutive commit acknowledgements. The first four runs measured the working tree before final validation and evidence edits. Combined traffic exercised the final implementation. The isolated TLS rehearsal on `d559997` uses generation timestamps from HTTP history for latency and intervals. Each row matched 2,500 of 2,500 steady receipts with zero missing, duplicate or out-of-order deliveries.

| Workload                    | Median |   p95 |   p99 |   Max | Max interval | Ask failed / sent |  Ask median / p95 |
| --------------------------- | -----: | ----: | ----: | ----: | -----------: | ----------------: | ----------------: |
| AI disabled                 |  10.64 | 17.72 | 28.86 | 31.76 |      2519.92 |                 — |                 — |
| 125 ms planner              |  10.24 | 17.59 | 61.96 | 64.82 |      2520.03 |               0/9 |   176.24 / 287.92 |
| 3,400 ms planner            |  10.23 | 18.38 | 40.87 | 43.17 |      2525.38 |               0/9 | 3441.46 / 3530.72 |
| Injected failure            |  10.83 | 17.25 | 53.18 | 58.06 |      2521.68 |  9/9 expected 503 |   161.27 / 252.84 |
| Combined + 3,400 ms planner |  14.15 | 23.51 | 53.92 | 57.68 |      2524.95 |               0/9 | 3447.51 / 3525.93 |
| Loopback TLS, AI disabled   |     15 |    25 |    44 |    50 |         2509 |                 — |                 — |

Direct runs recorded no PostgreSQL timeouts. Each hub used up to five connections including its dedicated live connection. Peak busy connections by row were 3, 4, 4, 3 and 5. The first four runs had at most one waiter per hub and a maximum acquisition time of 19.32 ms. Under combined load, both pools reached 22 waiters and acquisition took up to 163.56 ms.

The simulator started 2,986, 4,161, 2,219, 3,557 and 2,753 ms late respectively against the prefilled fixture deadline. Startup is separate from the steady intervals. Distributed recovery matched 2,164 receipts including 135 replays. All 30 receipts matched during the Redis interruption. The backlog peaked at three and drained 2,505 ms after restart.

Combined traffic included 450 prediction posts and 294 chat reviews. The fixture accepted 281, blocked nine and timed out four as intended. All 14,050 expected chat receipts matched.

Both TLS hubs served 25 clients. Ten reconnects replayed 60 deliveries with a maximum catch-up of 59.73 ms. All 340 additional live receipts matched. The packaged route returned 503 for a supported question with planning disabled and 200 for an unsupported forecast, leaving zero AI reservations. Redis recovery cleared two queued publications in 1,638 ms. Restoring the 45,077-byte backup on a fresh volume preserved sequence 84 and play advanced to 87.

Compared with the earlier `effa8ab` control, combined and TLS runs, maximum latency moved from 36.54 to 31.76 ms, 45.81 to 57.68 ms and 30 to 50 ms respectively. These are single local trials and the mixed traffic differs. With nine questions per mode, Ask p95 is also its maximum. The fixtures measure isolation and failure handling. Real Groq accuracy, token usage, latency, capacity and deployed delivery times remain unverified.

### Separately authorized Ask smoke check

Only after approval for one real request, use a fresh PowerShell 7 session in the repository root with Node 24, installed dependencies and a migrated local development database. Confirm remaining provider quota, billing and the same shared limits used by local services. Leave workers off. This command uses an in-memory synthetic game and stores usage in the local application ledger. It reads local connection and budget settings only after checking the temporary permission, key and limits. It rejects production and CI.

```powershell
$privateKey = Read-Host 'Groq key' -AsSecureString
try {
  $env:GROQ_API_KEY = [Net.NetworkCredential]::new('', $privateKey).Password
  $env:ASK_MODEL = 'openai/gpt-oss-120b'
  $env:ASK_SMOKE_OPT_IN = 'synthetic'
  $env:ASK_SMOKE_REQUESTS = '1'
  $env:ASK_SMOKE_TOKENS = '3800'
  npm.cmd run smoke:ask
  if ($LASTEXITCODE) { throw 'Check accounting before any further attempt' }
} finally {
  Remove-Item Env:GROQ_API_KEY, Env:ASK_MODEL, Env:ASK_SMOKE_OPT_IN, Env:ASK_SMOKE_REQUESTS, Env:ASK_SMOKE_TOKENS -ErrorAction SilentlyContinue
  $privateKey.Dispose()
}
```

Expect one stopped plan selecting `get_leaders` with `runs` and both correctness flags true. The synthetic leader is P. Das on 14 from six balls at sequence 9. Check the reported model, outcome, latency and usage when supplied. There is no retry. Unknown usage keeps the reservation. A refusal, denial, invalid plan or incorrect fact fails this check. A single success would establish neither broad accuracy nor p95.

For the default model the serialized smoke request reserves 3,480 tokens including 512 completion tokens. At the [120B list rates](https://console.groq.com/docs/model/openai/gpt-oss-120b) of $0.33 and $0.71 per million input and output tokens, this estimates $0.00135 or less at the reservation size. The 3,800-token guard corresponds to about $0.00145. These estimates cannot cap provider billing. Recheck prices before authorizing a call. The optional second and third synthetic cases need separate authorization and sufficient configured budgets. Three requests would allow at most 11,400 estimated tokens, about $0.00435 at those rates. The default one-request minute allowance will stop a second immediate request.

## Local production rehearsal

Use `npm.cmd run test:production` from a clean working tree with the browser and Docker prerequisites in [operations](OPERATIONS.md). The rehearsal manages two temporary Compose projects independently of the development and integration databases. The public overlay can be validated separately using `config --quiet`. CI checks both configurations with disposable credentials. It does not deploy or run the production load test.

The test checks empty and existing migrations, grants, seed preservation, a controlled account, redirect and path handling, same-origin session sharing, predictions, scoring and disabled chat. A loopback client and a separate edge container each exercise a shared twenty-attempt authentication window with changing forwarding headers. A signed-in fan tests the separate five-attempt chat allowance. The browser reconnects when its active API stops. A Redis interruption, simulator pause, full stack restart and restore to a fresh PostgreSQL volume are deliberate fault checks outside the normal timing window.

The WSS probe runs on the Docker edge bridge. It has no database or Redis connection. PostgreSQL stamps the ball after the match lock, before scoring and commit. The receiver records milliseconds at frame arrival using the same Linux kernel wall clock. This includes transaction work. Timestamps have millisecond resolution and a wall-clock step would invalidate the comparison. Compare every receipt with the fixed HTTP ledger and check generation intervals separately. After 50 consecutive live deliveries, ten clients disconnect for 15 seconds, replay and receive two more live deliveries. API logs supply independent socket counts during the stable phase. One Docker stats sample describes resource usage at that instant. No WAN, physical device, CPU quota or public certificate is involved.

### Single-host rehearsal results

On 24 December 2026 IST, revision `80aeb40` ran on Windows with Edge, Node 24.24.0, npm 11.21.3, Docker Desktop Engine 28.5.1 and Compose 2.40.3. The Linux VM reported 12 CPUs and 7.42 GiB. The runtime used the same Node and npm versions, Caddy 2.11.2, PostgreSQL 17.9 and Redis 7.4.8. This machine did not emulate the proposed two-vCPU allocation.

`npm.cmd run test:production` passed. Both services reported 25 active WSS clients. All 2,500 stable receipts for sequences 29–78 matched HTTP, with zero missing, duplicate or out-of-order deliveries. The ten returning clients received 60 replayed balls. All 340 other live receipts through 86 matched. Every live receipt took under one second. No unexpected closes or socket errors occurred. The table uses nearest ranks in milliseconds.

| Caddy and local TLS                             |   p50 |   p95 |   p99 |   Max |
| ----------------------------------------------- | ----: | ----: | ----: | ----: |
| 50 clients × 50 deliveries                      |    17 |    29 |   110 |   113 |
| Generation intervals, including reconnect phase |  2500 |  2503 |  2511 |  2511 |
| Live during reconnect phase                     |    13 |    21 |    22 |    22 |
| Connection start to replay ready                | 37.62 | 58.44 | 58.44 | 58.44 |

A single sample during steady load showed 51.35 and 51.92 MiB for the hubs, 18.97 for Caddy, 39.86 for PostgreSQL, 3.83 for Redis, 37.45 for the publisher and 42.11 for the simulator. Individual Docker CPU readings ranged from 0.17% to 3.28%. This snapshot excludes the probe and cannot establish peak use or sustained capacity.

Two source addresses each hit HTTP 429 on attempt 21 across both APIs despite changing spoofed forwarding headers. The shared token worked on both. With moderation off, five chat sends returned 503, the sixth 429 and history remained empty. A middle-bucket pick for over 2 earned three points on three runs. The browser navigated to a deep link at 360 × 740. The browser joined at 13. After stopping B it attempted to resume twice from 15, reached live again and received consecutive frames. A restarted hub served requests again.

During the separate Redis interruption both readiness probes returned 503, health stayed exact, account and chat attempts failed closed and guest HTTP and socket traffic continued. Both hubs recovered readiness and two queued publications cleared in 3,104 ms from starting Redis. The stopped simulator reported stalled play and resumed after 23. Recreating the stack preserved 24 previous deliveries, the signed session, pick and an imported chat fixture. The 41,992-byte custom dump matched on a separate fresh volume at 86. The restored simulator reached 89 with a contiguous ledger. These injected gaps are outside the ordinary cadence distribution. A physical reboot, off-host encryption and retrieval, public TLS, paid providers and deployed latency remain unverified.

### Direct regression checks on the same checkout

The local verification commands passed lint, formatting, type checks, compilation, local and release Compose validation, 130 unit, four contract, 99 integration and 40 browser tests. `test:chat` overlaps those suites. The cricket batch covered 1,000 games and 240,136 deliveries. Persistence verified 1,218 consecutive deliveries across five games. `test:timing` measured 30 intervals with a 2,515.66 ms maximum. `test:live` resumed after 3, matched through 5 and received 6 next.

Direct socket results below use the existing pre-COMMIT upper bound and post-acknowledgement cadence, in milliseconds. The first row includes 30 steady deliveries. Each two-hub row includes 50. Every steady receipt matched, with zero late receipts, gaps, duplicates, inversions or unexpected closes.

| Command            | Receipts | Median |   p95 |   p99 |    Max | Max interval |
| ------------------ | -------: | -----: | ----: | ----: | -----: | -----------: |
| `test:ws50`        |    1,500 |  10.68 | 37.18 | 41.41 |  48.40 |      2546.91 |
| `test:distributed` |    2,500 |  11.93 | 27.40 | 49.34 |  55.06 |      2534.04 |
| `test:predictions` |    2,500 |  11.12 | 27.47 | 33.66 |  34.76 |      2533.59 |
| `test:viewers`     |    2,500 |  13.26 | 56.84 | 97.82 | 100.57 |      2623.99 |
| `test:combined`    |    2,500 |  15.71 | 32.25 | 66.92 |  71.84 |      2532.47 |

Ten direct reconnects crossed the game change at 250 with a maximum catch-up of 39.41 ms. Distributed failure checks matched 2,164 receipts including 135 replays and all 30 outage receipts. The three-row backlog cleared in 1,564.52 ms. Combined traffic included 450 predictions and 350 result reads. Of 294 fixture reviews, 281 were accepted, nine blocked and four timed out. All 14,050 chat receipts matched. Maximum prediction POST time was 1,345.43 ms in the combined run and 2,287.66 ms with viewer traffic. Maximum combined chat acknowledgement and broadcast times were 1,580.36 and 1,584.34 ms.

During the first `test:mixed` run a Docker image build overlapped the workload. All 1,643 receipts matched, but the interval ending at 245 reached 3,145.51 ms between commit acknowledgements. Database generation timestamps were 2,498 ms apart there and at most 2,512 ms apart overall. That run failed the cadence check. An isolated repeat passed with 1,643 matching receipts, 12 replays, 76 snapshots, 38 histories, no timeouts and a maximum interval of 2,512.90 ms. The cause of the first delay remains unconfirmed.

The first browser run passed 39 of 40 cases. The held-history test waited for a login invitation before releasing the response containing the chat mode. The updated test requires that the invitation be absent during the hold and visible after the moderated response. It still checks the intervening live message and both acknowledgement orders. All 40 Edge cases passed on the repeat.

## Commentary verification

### Windows report encoding and late delivery

On Windows with Node 24.24.0 and PowerShell 7.7, capturing the native UTF-8 bytes `E2 80 94` under code page 437 produced U+0393, U+00C7 and U+00F6 before JSON parsing. Under UTF-8 the same Node output yielded U+2014. The wrapper now explicitly decodes Node stdout as UTF-8 and restores the previous encoding in a finally block. The demonstrated defect was in PowerShell capture. The original terminal settings and original database are unknown.

Run `& .\tests\ai\granite-encoding.ps1` in a fresh PowerShell 7 session with Docker Desktop. The full mock run under code page 437 passed with 120 fixture calls, zero real calls, the expected em dash and the original encoding restored. No Unicode replacement was applied to application text.

The isolated commentary integration test withheld Granite's mocked C selection until delivery 2 reached the fan. The recorded text for delivery 1, “A single off Khan — Das takes strike.”, matched the UTF-8 bytes read from PostgreSQL, the live frame, HTTP history and socket replay. Delivery 2 stayed pending and the cursor held at 2. Three Edge checks passed via `npm.cmd run test:e2e -- tests/e2e/live.spec.ts -g "UTF-8|paused row"`. They used a second deterministic line to check rendered text, live updates, replay and missed-line repair while paused.

### Coverage

Run the unit, integration and browser commands above without keys. The tests cover real PostgreSQL locking and commit order, expired and cancelled work, a stale completion, shared limits, a scored prediction, the end of an innings and game, late cache writes, paused feed updates and reconnect. The Redis restart test includes a second outage during an enrichment. Fake completions are test data only.

Run the following separately with the isolated services available. Each run uses the same 217-ball prefill, 50 live balls and two groups of 25 clients as the direct distributed test. The harness delays the first claim on each new sequence by one second to preserve the entire original delivery latency assertion. It uses a separate database pool, enlarged fixture-only limits and overlapping one-sequence jobs. Slow calls span the next commit. Checks compare the complete initial pending ball, the terminal database state and each individual socket enrichment. Failed calls are first attempts only. Retry timing and exhaustion have separate integration coverage.

```powershell
npm.cmd run test:distributed -- --stable --commentary=normal
npm.cmd run test:distributed -- --stable --commentary=slow
npm.cmd run test:distributed -- --stable --commentary=failed
```

Local trials with Node 24.24.0 used the equivalent direct `node --import tsx tests/realtime/distributed.ts` commands after building shared types. Times are milliseconds. The ball columns measure from immediately before COMMIT to receipt. The interval column measures consecutive commit acknowledgements. The reference row is historical. The remaining rows are local synthetic trials without TLS. Other local verification overlapped portions of these runs, so differences cannot be attributed solely to AI.

| Condition                | Call median | Ball median |   p95 |   p99 |   Max | Max interval | Line receipts |
| ------------------------ | ----------: | ----------: | ----: | ----: | ----: | -----------: | ------------: |
| Prior direct two-hub run |           — |       11.93 | 27.40 | 49.34 | 55.06 |      2534.04 |             — |
| 100 ms success           |         106 |       13.34 | 25.27 | 61.96 | 63.34 |      2550.51 |          2500 |
| 3400 ms success          |        3407 |       11.47 | 33.43 | 73.95 | 75.52 |      2561.80 |          2500 |
| 3400 ms server failure   |        3406 |       12.91 | 40.77 | 47.92 | 50.75 |      2579.62 |             0 |

All 2,500 ball receipts in each trial matched with no gaps, duplicates, inversions or receipts reaching one second. Both success trials completed 50 lines. The failure trial left 50 pending jobs. The slow trial's maximum was 20.46 ms higher than the reference. These results establish neither sustained worker throughput under real quotas nor timing on the deployed link. Initial fixtures exposed awkward wording for multiple extras. The validator and generated vocabulary now keep the quantity beside the extra type.

### Regression checks on `effa8ab`

An isolated repeat of `npm.cmd run test:distributed -- --stable --commentary=slow` on the committed code matched all 2,500 deliveries and 2,500 updates. The 50 fake calls took 3,407 ms at the median, with a 3,415 ms maximum. The maximum receipt latency was 9.59 ms above the new disabled control. It was 8.93 ms below the previous checkout's control. This spread does not establish a causal effect or a production latency guarantee.

| Local run                     | Steady receipts | Median |   p95 |   p99 |   Max | Max interval |
| ----------------------------- | --------------: | -----: | ----: | ----: | ----: | -----------: |
| `test:distributed` (disabled) |           2,500 |  10.26 | 17.55 | 34.28 | 36.54 |      2519.98 |
| Slow commentary repeat        |           2,500 |  10.33 | 24.07 | 43.30 | 46.13 |      2524.48 |
| `test:predictions`            |           2,500 |  11.09 | 17.35 | 29.40 | 31.98 |      2520.79 |
| `test:viewers`                |           2,500 |  12.37 | 21.94 | 25.92 | 28.87 |      2521.43 |
| `test:combined`               |           2,500 |  14.36 | 23.32 | 43.35 | 45.81 |      2518.23 |
| Local Caddy and TLS, disabled |           2,500 |     15 |    23 |    28 |    30 |         2509 |

The direct runs use the commit brackets described above. The TLS rehearsal uses the generation timestamps from HTTP history. All listed steady receipts matched and stayed below one second. The separate distributed recovery phase matched all 2,164 receipts, including 135 replays. The first Redis outage matched 30 deliveries. Six subscribers received the commentary during a second outage. Both hubs replayed it after recovery. Combined traffic included 450 predictions, 294 fixture reviews and 14,050 matching chat receipts.

Lint, formatting, type checks, build and Compose configuration checks passed. On Windows, `npm.cmd test` passed 148 unit and four contract cases, `test:integration` passed 116 and `test:e2e` passed 41 in Edge. Hosted CI also passed with Chromium. The two-process budget test admitted one of two simultaneous reviews, admitted two commentary calls and stopped the next claim. The scored pick and leaderboard remained identical.

`test:cricket` covered 240,136 deliveries in 1,000 games. `test:persistence` replayed 1,218 from five games. `test:timing` had a 2,519.00 ms maximum across 30 intervals. `test:live` started 3,137 ms late against the initial fixture deadline, resumed after 3, replayed through 5 and received 6 next. Startup delay is separate from the steady intervals. `test:ws50` matched all 1,500 steady receipts with a maximum of 22.10 ms. `test:mixed` matched 1,643 receipts with 12 replays and a maximum interval of 2,525.65 ms.

`test:production` used temporary local volumes and loopback TLS. Applying all six migrations and repeating startup passed. The packaged worker stayed disabled and its status check left zero reservations. Each API served 25 WSS clients. Ten returning clients replayed 60 balls with a maximum catch-up of 56.74 ms. The other 340 live receipts matched. Recovery cleared two pending publications in 1,657 ms from Redis restart. Restoring a 45,072-byte dump preserved sequence 84 and the simulator reached 87. No public link or real inference was involved.

### One authorized commentary check

Only after separate approval for **one** Groq request, use a fresh PowerShell 7 session in the project root. Use Node 24, installed dependencies, a migrated local development database and the same limits as the other processes. Confirm the selected model, remaining allowance and provider billing settings. Keep continuous inference and moderation off. Do not store opt-in flags or the key in the command history.

```powershell
docker compose up -d --wait postgres
npm.cmd run db:migrate
if ($LASTEXITCODE) { throw 'Migration failed' }
$privateKey = Read-Host 'Groq key' -AsSecureString
try {
  $env:GROQ_API_KEY = [Net.NetworkCredential]::new('', $privateKey).Password
  $env:COMMENTARY_PROVIDER = 'groq'
  $env:COMMENTARY_MODEL = 'openai/gpt-oss-20b'
  $env:COMMENTARY_SMOKE_OPT_IN = 'one'
  npm.cmd run smoke:commentary
  if ($LASTEXITCODE) { throw 'Commentary verification failed' }
} finally {
  Remove-Item Env:GROQ_API_KEY, Env:COMMENTARY_PROVIDER, Env:COMMENTARY_MODEL, Env:COMMENTARY_SMOKE_OPT_IN -ErrorAction SilentlyContinue
  $privateKey.Dispose()
}
```

The separate script uses one synthetic boundary scored by the cricket engine. It reserves and accounts in local PostgreSQL, never selects a queued ball, never retries, refuses CI and production, and prints validation status, model, latency and usage when available. A denied reservation makes zero calls. A missing usage field is unknown. If a response or commit is lost, check the provider console before any further authorized test. The owner-run observation is recorded above.

### Earlier hypothetical traffic assumptions

Illustrative assumptions only. Each cell gives requests and total input plus output tokens. Allow one commentary call per 2.5 seconds at 300 input and 100 output tokens, one moderated message per minute at 250 plus 50, and six questions per hour with one call each totaling 1,200 plus 300 per question. No measured token counts, retries, historical jobs, summaries, audio or pricing are included.

| Duration |              Commentary |          Moderation |               Ask |
| -------- | ----------------------: | ------------------: | ----------------: |
| 1 hour   |         1,440 / 576,000 |         60 / 18,000 |         6 / 9,000 |
| 24 hours |     34,560 / 13,824,000 |     1,440 / 432,000 |     144 / 216,000 |
| 7 days   |    241,920 / 96,768,000 |  10,080 / 3,024,000 | 1,008 / 1,512,000 |
| 30 days  | 1,036,800 / 414,720,000 | 43,200 / 12,960,000 | 4,320 / 6,480,000 |

At this assumed size commentary alone needs 24 requests and 9,600 tokens per minute. An allowance of 10 requests per minute, 100 per day, 8,000 tokens per minute and 200,000 daily cannot sustain the demo. Even assigning the entire daily request allowance to commentary leaves 34,460 deliveries uncovered. For N historical lines allow another N calls and 400N tokens per pass under these assumptions. Three attempts could triple those numbers. Confirm actual input, reasoning, output, pricing, traffic, concurrent capacity and a hard spending ceiling before any activation.

## Moderation checks

`test:chat` selects moderation and chat cases already included in the unit and integration suites. They use injected decisions, synthetic HTTP responses and isolated local storage. The distributed outage phase checks that neither hub requests moderation when Redis is unavailable. Browser tests exercise the real API through the local Vite proxy. These tests measure integration behavior. They cannot establish model quality, account access, quotas or provider latency.

The combined workload schedules six attempts per 2.5-second delivery, equivalent to about 144 reviews per minute if sustained. This is synthetic demand. Before enabling any paid moderator verify shared account capacity across both hubs, request and token limits, cost per review, concurrent use by other features, timeouts and enforced spending limits. Provider use needs separate authorization and live validation.

The optional live check requires separate authorization for up to four inference requests. Keep `GROQ_API_KEY` in the ignored root `.env` and set `CHAT_MODERATION_PROVIDER=groq` and `CHAT_MODERATION_MODEL=openai/gpt-oss-20b` there. From the project root in PowerShell, only after approval, run

```powershell
$env:CHAT_SMOKE_OPT_IN = 'yes'
try {
  npm.cmd run smoke:moderation
} finally {
  Remove-Item Env:CHAT_SMOKE_OPT_IN
}
```

The command checks English cricket vocabulary, Hindi, Hinglish and a targeted threat. It uses the migrated local database and waits 61 seconds between cases to respect the shared minute budget. It stops on a provider failure, never retries and exits nonzero on a mismatch. It runs separately from startup, installation, tests and hosted CI. No live result is claimed.

The focused chat run passed six unit and eight integration cases. It exposed an omitted history cursor defaulting to zero, which selected the oldest 40 messages. The regression checks that omission returns positions 6–45 while explicit zero returns 1–40, including a low identity committed after a larger one. Concurrent sends on two hubs yielded five successes and one 429, with only five reviews. A second user spent an independent window on five blocked reviews. The first user could send again after ten seconds.

## Evidence

On Windows with Node 24.24.0, npm 11.21.3 and Edge, 263 distinct cases passed across 122 unit, 3 contract, 99 integration and 39 browser tests. The focused moderation and chat command repeats 14 of those cases. The cricket check covered 240,136 deliveries across 1,000 seeds. The persistence check replayed all 1,218 balls from five games.

The largest interval in the standalone timing check was 2,513.18 ms. The mixed workload peaked at 2,689.23 ms with all 1,643 receipts including 12 replays. The reconnect check replayed through 5 and received 6 live. The single-hub workload matched 1,900 receipts with ten reconnects across rollover. The two-hub control and prediction-only workloads each matched 2,500 stable receipts, with maxima of 106.51 and 48.77 ms. During the separate Redis outage both hubs refused chat before review, all 30 ball receipts arrived and the publisher cleared its three pending rows.

On 24 December 2026, `61d96a0` passed 245 distinct tests on Windows with Node 24.24.0, npm 11.21.3 and Edge. These included 116 unit, 3 contract, 91 integration and 35 browser cases. The delivery and prediction measurements appear under **Reserving dispatch capacity**.

The browser reproduced a confirmed pick disappearing when an older settlement response arrived at the same delivery watermark. Merging receipts by game, innings and over fixed it. Other cases check a late confirmation after reconnect, switching accounts during a submission, zero points and an unplayed over after an early chase.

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

### Reserving dispatch capacity

On 24 December 2026, Windows loopback, Node 24.24.0 and npm 11.21.3, the original server (`5fdba62`, probes in `df24e96`) and `61d96a0` used the same seed, ranges, transport, publisher and connection budget. The three pairs alternated run order, starting with picks on the original server and with the control on the revised one. Each row covers 7,500 live receipts. Times in ms are medians of the three run statistics except Max, which includes every receipt.

| Configuration        | Median |    p95 |    p99 |    Max | Individual p95s          |
| -------------------- | -----: | -----: | -----: | -----: | ------------------------ |
| Shared pool, control |  14.18 |  24.22 |  28.70 |  59.91 | 24.22 / 24.15 / 31.61    |
| Shared pool, picks   |  13.54 | 121.19 | 153.28 | 243.15 | 121.19 / 121.38 / 113.70 |
| Reserved, control    |  20.13 |  40.31 |  51.28 |  94.27 | 40.31 / 42.28 / 32.82    |
| Reserved, picks      |  21.22 |  37.23 |  60.18 | 171.33 | 37.23 / 116.23 / 35.37   |

All 30,000 receipts matched PostgreSQL in order. The longest acknowledgement interval was 2,686.32 ms. Loaded p95 fell 83.96 ms (69.3%) and p99 fell 93.10 ms (60.7%). The median rose 7.68 ms (56.7%). The unloaded median also rose 5.95 ms. With the reservation, picks added 5.4% to the control median. These runs do not establish a 1% difference.

On 300 loaded hub deliveries per configuration, p95 combined checkout for the watermark and history fell from 106.54 to 0.24 ms. All 22 original deliveries with at least one receipt above 60 ms fell on burst ticks. The slowest reserved receipt came on ordinary sequence 260. Its COMMIT bracket took 158.39 ms and both PostgreSQL hints arrived about 158 ms after the pre-COMMIT sample. The cause of that delay is unknown.

Peak observed pool queues were 22 before and after. Median POST time rose from 115.28 to 179.43 ms. Median ordinary and closing writer transactions went from 25.22 / 29.79 to 37.17 / 41.73 ms. In separate exploratory trials, loaded p95 was 57.18 ms with shared prediction locks alone and 19.16 ms with a reserved connection alone. The shared locks failed the sustained cutoff check above.

To check host variability, the original server ran again after the three pairs per configuration. Control and loaded p95 were 36.26 and 202.83 ms. Loaded p95 checkout was 169.87 ms and median POST was 183.98 ms. All 5,000 receipts matched. The reservation isolates live reads but leaves one fewer request slot. These sequential runs cannot isolate a change in POST cost.

In the browser-pattern check each run delivered 2,500 signed-in receipts plus 96 live guest receipts and four replays. All 450 picks and 350 settlement refreshes passed. Live p95 on the original, reserved and repeated original runs was 119.55 / 43.29 / 221.96 ms. Personal refresh p95 was 102.93 / 219.70 / 218.97 ms. Each hub made 210 standings reads including personal queries, up from eight without viewer reads. They repeat the aggregation, but keeping one database snapshot per request avoids mixing ranks and private results across a settlement.

The distributed fault phases matched 2,164 receipts including 135 replays and all 30 Redis outage receipts. Maximum catch-up was 34.33 ms. The publisher cleared its three pending rows 1,541.49 ms after replacement began.

The standalone timing and mixed runs peaked at 2,555.33 and 2,541.83 ms over 30 intervals each. The mixed run delivered 1,643 receipts including 12 replays. At 252 the deadline was 10 ms late. PostgreSQL, host wall and monotonic intervals were 2,484 / 2,483 / 2,483.51 ms. All stored delivery timestamps and subsequent deadlines agreed with the writer. The earlier 4,500 ms anomaly did not recur. The original report lacks paired clock samples for the preceding tick.

The single-hub check delivered all 1,900 receipts including 60 replays. Ten clients reconnected across rollover in at most 94.93 ms. The separate reconnect script resumed through 5 and received 6 live. Its first tick started 4,999 ms after the initial fixture deadline, before any steady interval.

### Chat alongside predictions

On Windows loopback with Node 24.24.0 and npm 11.21.3, the same browser-pattern workload ran on the prior server (`ffea6a2`), with chat available but idle (`test:viewers`) and with active chat (`test:combined`). Each run used 25 stable sockets per hub for deliveries 218–267, plus two guest reconnects across hubs, 450 predictions and 350 authenticated result refreshes. Times in ms use the existing pre-COMMIT upper bound and all 2,500 stable receipts per run.

| Workload          | Median |   p95 |   p99 |   Max | Largest simulator interval |
| ----------------- | -----: | ----: | ----: | ----: | -------------------------: |
| Prior viewers     |  16.68 | 30.89 | 44.48 | 46.68 |                    2545.92 |
| Viewers           |  10.84 | 24.01 | 39.86 | 42.15 |                    2534.92 |
| Viewers with chat |  14.87 | 26.83 | 36.09 | 47.69 |                    2564.22 |
| Repeat with chat  |  14.56 | 39.10 | 89.56 | 91.71 |                    2537.99 |
| Repeat viewers    |  15.62 | 28.73 | 40.12 | 41.43 |                    2526.28 |

The second pair ran in reverse order on `6e38726`. The observed p95 was 2.82 ms higher with chat active in the first pair and 10.37 ms higher in the second. The two combined p95 values fall on opposite sides of the prior server's 30.89 ms. These runs show variation in tail latency and do not isolate its cause.

No run had missing, duplicate, invalid, inverted or one-second receipts. No unexpected closes, delivery or chat read failures, writer failures, PostgreSQL timeouts, Redis errors or publisher failures were reported.

In the repeated combined run, delivery 224 took 91.71 ms at the slowest client. The interval from the pre-COMMIT sample to acknowledgement was 76.93 ms, compared with 3.65 ms at the same delivery in the first combined run. Both PostgreSQL notifications arrived around 76.9 ms after the sample. Both hubs waited under 0.1 ms for the reserved session on each live read. The trace localizes most of the delay to the commit interval, but cannot identify its cause. The comparison includes every receipt, including this spike.

In each combined run, six simultaneous chat attempts followed each of the first 49 commits. Injected reviews used 80–540 ms delays, seven 1,450 ms slow approvals and four requests that exceeded the four-second deadline. Each hub started 147 reviews. Peak active reviews were 3 and 4, with zero queued or saturated. Of 294 attempts, 281 committed, nine returned 422 and four returned 503. Every stable socket received the 281 committed messages once in database order. The two guests read 12 and 13 rows on recovery and each assembled the full conversation after deduplication.

| Chat timing in ms                           | Median |    p95 |     p99 |     Max |
| ------------------------------------------- | -----: | -----: | ------: | ------: |
| Send to parsed 201, 281 requests            | 376.90 | 651.26 | 1485.67 | 1595.42 |
| Send to socket receipt, 14,050 observations | 380.46 | 656.53 | 1489.87 | 1599.33 |
| Socket receipt relative to parsed 201       |   3.98 |   5.37 |    8.47 |  191.37 |
| Repeat, send to parsed 201                  | 419.11 | 649.95 | 1486.87 | 1581.15 |
| Repeat, send to socket receipt              | 423.88 | 654.03 | 1491.24 | 1586.70 |
| Repeat, receipt relative to parsed 201      |   3.99 |   5.74 |   42.66 |  135.19 |

In the first combined run, PostgreSQL acquisition p95 / maximum was 68.40 / 198.64 ms on A, 68.62 / 174.57 on B and 0.18 / 0.26 on the writer. Each API peaked at five PostgreSQL sessions including the reserved delivery session. Event-loop delay p99 / maximum was 20.69 / 25.17 ms on A, 20.76 / 25.30 on B and 20.73 / 29.69 on the writer. In the repeat, acquisition p95 / maximum was 74.60 / 393.65 ms on A, 72.09 / 356.27 on B and 0.14 / 0.20 on the writer. Event-loop p99 / maximum was 20.58 / 25.48, 20.58 / 25.54 and 20.68 / 28.70 ms respectively. The simulator, clients and driver share the writer process. These local measurements do not cover deployed transport or real provider latency.

### Controlled failures

The reconnect phase uses accelerated deadlines with the actual transactional writer. Five clients moved from A to B across innings and back across a game change. After shutting down A, ten clients reconnected to B. Five stayed on B throughout and two new clients joined the restarted A. All 2,164 expected receipts matched, including 135 replays. The maximum catch-up time was 29.89 ms and the maximum live upper bound was 21.53 ms. The test verifies the expected server shutdown code on each affected connection.

In the separate six-client Redis experiment, a silent server caused authentication to return 503 in 405.68 ms. With Redis stopped, three deliveries committed and HTTP history agreed with PostgreSQL. All 30 receipts matched and the maximum live upper bound was 21.25 ms. Both command and subscriber connections and the publisher were ready 616.58 ms after the replacement Redis answered a probe. From the start of container replacement, reconnection took 1,328.13 ms and the backlog reached zero at 1,483.68 ms. Later hints did not duplicate fan receipts.

The repeat also matched 2,164 receipts and 135 replays. Maximum catch-up was 25.59 ms. The separate outage matched 30 of 30, recovered connectivity 587.41 ms after the probe and drained the three pending rows 1,455.24 ms after restart began. Neither controlled phase had unexpected disconnections, duplicates, gaps, inversions or one-second live receipts.

Across the additional integration runs the highest catch-up time was 57.34 ms. One focused rerun reached 290.30 ms for a live receipt during accelerated failure testing, with all 2,164 receipts correct and no threshold breach. Its cause is unconfirmed. The ordinary 2.5-second benchmarks above exclude these fault runs.

## Live browser checks

The four chat flows passed in Edge as part of 39 browser cases. They cover guest history, keyboard signup and sending, both orders of acknowledgement and socket receipt, delayed history, duplicate frames, blocked messages, cooldown, service failures, session expiry, literal HTML-like text and offline catch-up while preserving a draft. Scrolling up holds the visible list until the reader returns to the latest messages. Local screenshots cover guest and signed-in states, moderation feedback with the draft masked and conversation at 320, 360, 390, 768 and 1,366 px. A 390 × 460 viewport checks the score and input together with reduced vertical space. Physical phone keyboards remain unverified.

A 281-emoji paste originally hit the browser's UTF-16 limit at 280 emojis, silently leaving a sendable draft. The input now allows enough room for the code-point counter to show the error and disable sending. An initial outage fixture also intercepted a shared JavaScript module. Restricting it to the chat endpoint isolated the intended error.

The prediction cases exercise keyboard selection, a held submission and a second click, a real duplicate, a rejected session, offline settlement, over 20 and the next innings. A signed-in fan sees the result, earned points and rank. A guest receives the same standings from the socket without a second HTTP read after a successful refresh. The layout test saves ignored screenshots at 320, 360, 390, 768 and 1,366 px using real picks in an isolated game.

The first Edge run timed out waiting for the retry button. Strict Mode had started a second leaderboard request that bypassed the simulated 503. Deferring startup until after the first cleanup fixed it. All five prediction cases passed with an explicit check for exactly one request before retry.

The browser held the HTTP response at sequence 5 while 6 committed. A single socket resumed at 5 and received 6–12. Other cases dropped and duplicated frames, forced a future cursor, held stale data and took the browser offline at 247. The score stayed visible through the interruption and the feed resumed across game 2. Seeds 53 and 69 verified a successful chase and an all-out tie. The layout checks cover 320, 360, 390, 768 and 1,366 px, reduced motion, overflow, browser errors and reading older balls as new ones arrive.

A snapshot at 251 followed by legacy 252 and projected 253 reached live on one socket and applied 254. Further cases covered a single legacy ball, 32 legacy balls across innings, game rollover, a live ball overtaking HTTP, a snapshot ahead of a missing frame, failed refresh, disconnection and stale responses. Assertions compare the score, overs, active players and recent sequences with the API after recovery. A controlled clock verified the initial waiting state, ten-second stall detection across reconnects and return to play.

React Strict Mode initially issued two snapshot requests. Deferring startup by a microtask lets cleanup cancel the first mount. Adding a match retry button made the diagnostics retry selector ambiguous. It now checks keyboard focus on the exact button inside the account dialog. The Vite proxy can log a connection reset when the fault tests interrupt sockets. Screenshots stay in the ignored local cache.
