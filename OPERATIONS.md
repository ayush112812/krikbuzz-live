# Single-host operations

The production stack targets Ubuntu 24.04 LTS with Docker Engine, the [Compose v2 or v5 plugin](https://docs.docker.com/compose/intro/history/) and DNS pointing to Caddy. Two hubs share one machine. Losing that host stops every service. See the [public verification results](TESTING.md#public-release-on-27-december-2026) for the observed scope and outstanding failures.

**Check the release map first.** On 27 December 2026, API A, API B and the complete Caddy/PWA bundle advanced from `32f958a` to `65c00a8`. The recap worker stayed at `2bfdd20`. Both simulators, the publisher and the commentary worker stayed at `d2815ed`. PostgreSQL and Redis stayed in place. A single checkout or `KB_RELEASE` value cannot reconstruct that selection.

Later that day the [delivery lookup update](TESTING.md#api-update-at-116f0a8) moved API A and then API B to `116f0a8`. Caddy/PWA stayed at `65c00a8`. The recap worker stayed at `2bfdd20` and both simulators, the publisher and commentary stayed at `d2815ed`. All eight unaffected services retained their identities and start times. The prior `65c00a8` API image was retained for rollback. Keep the individual image selections when recreating services.

The base examples below are for initial provisioning or isolated rehearsal. Before an authorized update, match every service to the protected inventory, image digest, project, settings, activation boundaries and command overrides. Preserve the live-only recap cutoff and held jobs. Use the approved project name in `PROJECT` and an owner-only absolute path outside the repository in `STATE_DIR`. Keep the private release manifest, commands, checksums, credentials and backup recipient records separately. Never post the rendered configuration.

For a compatible application-only change, compare the effective plans privately and reject unrelated differences. Verify the encrypted backup off-host in an empty isolated database, including all nine migrations, usage accounting and recap retry mappings. Check a read-only guest across the switch. Drain and replace one API at a time with a healthy peer. Verify each image, health, readiness, ordered replay and another live delivery before continuing. If the proxy or PWA changes, replace the complete proxy bundle separately while preserving TLS volumes. Recheck unaffected service identities. On a regression restore only the affected compatible images, one at a time, keeping newer data and accounting. Monitor every minute for at least 15 minutes and across rollover.

## Rehearse on a development machine

With Node 24, npm 11, local Linux containers and Chromium installed, use PowerShell from the repository root.

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run test:production
```

For installed Edge, set `$env:PLAYWRIGHT_CHANNEL = 'msedge'` instead of installing Chromium. Keep other benchmarks idle. Reserve loopback ports 18080 and 18443 and the unused Docker subnet 172.30.239.0/28. The runner builds both images, generates random credentials, creates fresh projects, exercises outages and restores a dump in memory. It removes only its own test projects and volumes on exit. A hard interruption may leave `kbtest…` resources. Identify their Compose labels and volumes before any cleanup.

Only the rehearsal overlay publishes these two loopback ports. Caddy uses its internal CA for localhost. The Node clients trust that particular CA and check the name. A temporary browser pins the verified leaf public key. No system trust store changes. See [test scope and measurements](TESTING.md).

## Offline shell updates

After release approval, build the proxy from a clean tracked checkout. Keep each build's HTML, hashed assets, icons, manifest and root `/sw.js` together. Retain the previous proxy image. Check the script and manifest return JavaScript and manifest JSON with `Cache-Control: no-cache`. A missing hashed asset must return 404. Verify a new browser profile and an upgraded one. Close all old tabs and standalone windows to let a waiting worker activate, then reopen online before testing airplane mode. Keep the browser process running briefly after closing controlled tabs. Verify the active worker and asset hashes, then confirm the saved scorecard, replay cursor and unrelated storage survive a normal reopen. Do not clear site data to force activation.

To roll back, restore the last compatible proxy bundle including its worker at the same URL and scope. A broken install leaves the prior shell active. If returning to a release that predates the worker, serve a temporary retirement script at `/sw.js` with JavaScript MIME and revalidation. Have it wait for old tabs to close, delete only cache names matching `^krikbuzz-shell-[a-f0-9]{64}$` on activation and unregister its own registration. Leave it available for returning clients. Returning HTML or removing the script can strand the installed worker. Keep unrelated caches, IndexedDB, cookies and other origin data intact. Verify an existing profile receives the rollback online, closes all tabs and reopens on the expected version. No database or inference changes are needed for a shell rollback.

## Check the existing EC2 host

Use strict SSH host verification, an existing local identity and no agent forwarding. Check the instance ID, region and zone against the approved target. Inspect `ip route`, `ss -lnt`, `df -h /`, `free -h`, `timedatectl`, `sudo ufw status verbose` and `systemctl --failed`. Confirm the Elastic IPv4 association and the security group separately in EC2 before activation. Restrict SSH to the administrative source. Only Caddy needs inbound TCP 80 and 443 for the application. Review IPv6 separately.

Use `sudo docker` on a host with sudo-based administration. Inspect `ps -a`, `volume ls`, `network ls` and the IPAM configuration of existing networks. Check for collisions with the API bridge `172.30.239.0/28`, including VPN and VPC routes. Changing it also requires changing the exact peer address in the API validator, Compose and tests. Avoid publishing storage and API ports even with a firewall. [Docker can divert published traffic before UFW filtering](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw).

Use a protected directory outside the checkout. Verify ownership, mode 0700 and absence of symlinks. The names below are examples.

- `$STATE_DIR/incoming/` holds checked archives and their checksums.
- `$STATE_DIR/releases/<full-commit>/` holds a separate tracked tree per release. Retain the previous compatible release and image tags for rollback.
- `$STATE_DIR/.env.production` is a private 0600 file generated only after hostname approval.
- `$STATE_DIR/backups/` stages encrypted copies. `$STATE_DIR/scripts/` is reserved for reviewed host maintenance jobs. Use the versioned tools in each release's `ops/` for setup.

## Prepare a release

Check `sudo docker version`, `sudo docker compose version`, `sudo docker buildx version` and `systemctl is-enabled docker`. Restrict Docker access like root access. Build each target separately on a small host and avoid building during live play or benchmarks. Watch CPU, swap, free space and build-cache growth. No CPU or memory limits are assumed.

Export only a reviewed, CI-passing revision on the development machine. Pin its full SHA independently of any later local commits. Use `git -c tar.umask=0022 archive --format=tar --output=$archive $revision` in PowerShell with a new output path. Verify a SHA-256 checksum at both ends. Transfer only the approved archive and digest over verified SSH and extract into a new empty release directory. No repository login, working directory, `.env`, backup or cloud key belongs in it.

Compare `tar -tf` with `git ls-tree -r --name-only` before transfer. Use SFTP or SCP with strict host verification. On the host check `sha256sum` against the locally recorded digest before extraction. Create the revision directory with `mkdir -m 700` without `-p` so an existing release stops the operation. Extract as the deployment user with `tar --no-same-owner --same-permissions -xf "$ARCHIVE" -C "$RELEASE"` for the verified Git archive. Keep the non-executable PostgreSQL initialization script readable by the container user (0644). Do not use a recursive permission change. Check the extracted tree against the archive.

## Activation inputs

A custom domain or a free DNS hostname can work if the operator controls the record, renewal and certificate issuance. Use a bare lowercase DNS name with ordinary ASCII labels and an alphabetic suffix. Do not use a URL, wildcard, port, forwarding service or additional HTTP proxy. Check provider renewal rules, CAA restrictions and shared-domain certificate limits. Record the current DNS values and TTL. With authorization, set the host's A record to the associated Elastic IPv4 using the authoritative DNS provider. Resolve it from independent resolvers and check for a conflicting CNAME or stale AAAA before starting [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https).

The generator sets `KB_HOST`, `KB_RELEASE`, `KB_NAMESPACE`, `KB_POSTGRES_PASSWORD`, `KB_OWNER_PASSWORD`, `KB_DB_PASSWORD` and `KB_JWT_SECRET`. Redis is unauthenticated within the isolated storage network. Do not attach untrusted clients. The SPA uses same-origin `/api` and `/ws` without separate origin or endpoint variables. The two APIs share the signing key and issue 30-minute sessions. The base stack fixes `AI_ENABLED=false` and `CHAT_MODERATION_PROVIDER=off`. Leave provider credentials out of the release and generated settings. See [production AI activation](#production-ai-activation) for the separately approved overlay and private runtime files.

Keep a private configuration directory outside all releases. From the release directory, on first installation only, generate a new file with Node 24. Set `SITE` to the bare public hostname and `REV` to the verified revision first. Use a separate, restricted shell without inherited `KB_*` overrides. The example uses the same Node image as the application build.

```bash
set -eo pipefail
umask 077
install -d -m 700 "${STATE_DIR:?}"
export SETTINGS="${STATE_DIR:?}/.env.production"
sudo docker run --rm --network none --user "$(id -u):$(id -g)" \
  -v "$PWD/ops/configure.mjs:/configure.mjs:ro" -v "${STATE_DIR:?}:/private" \
  node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 \
  node /configure.mjs /private/.env.production "${SITE:?}" "${REV:?}"
```

The generator refuses to overwrite a file. It generates independent 32-byte hexadecimal secrets for bootstrap, migrations, runtime and signing, plus a shared namespace. Back up this file separately under encryption. For later releases retain the file and change only `KB_RELEASE` to the new verified tag. PostgreSQL initializes roles only on an empty volume. Replacing a password in Compose alone cannot rotate an existing database role. Changing the signing key invalidates sessions and changes rate-limit keys.

The internal API bridge assigns dynamic addresses only from 172.30.239.8/29 within 172.30.239.0/28. Caddy must retain 172.30.239.2 even when both hubs start first. Check the effective IPAM range and the actual network after an upgrade. Plan network recreation during the maintenance window if an older bridge still uses the entire subnet. Preserve all data volumes.

### Canonical site and selected AI profile

The owner reports an existing m7i-flex.large in Mumbai with an associated Elastic IP, Ubuntu 24.04, Docker and Compose, two vCPUs, 8 GiB RAM and 50 GiB encrypted gp3. The owner completed registrar verification and checked both DNS names against the intended address. Ports 80 and 443 were unreachable before launch. These are owner observations. No production connectivity or firewall state is inferred from a local rehearsal.

1. After separate authorization, pin the new reviewed revision. Use the existing release archive, backup and restore steps below. Check both DNS records, stale AAAA records and CAA, the associated static IP, inbound 80/443, host firewall, time, disk and available memory. Use `KB_HOST=krikbuzz.in` in private settings without a prefix, scheme or port. The alias derives from the same value. Never set the rehearsal redirect port in the public overlay.
2. From that release use the `kb` wrapper below. Run `kb --profile tools config --quiet`, build the two images and run `kb run --rm --no-deps -T --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile`. Keep the previous revision, images and compatible settings. Stop if validation fails. Apply through 0008, confirm nine distinct migrations, seed idempotently and verify both hubs and the simulator before starting Caddy.
3. Caddy manages certificates for both names with persistent data and config volumes. HTTP on either name and HTTPS on the alias issue 308 directly to the primary HTTPS URL with the original path and query. Use the primary hostname for WSS. Expose no other application ports. After authorization, verify certificate chains for both names, all three redirects including repeated encoded parameters, exact health, readiness, WSS replay, 50-client load and mobile fan flows.
4. Keep inference disabled for the initial checks. For the separately approved AI phase, merge [the selected route settings](ops/ai-profile.example) into the protected file and follow [AI activation](#production-ai-activation). Keep budget approval and secret mounts separate. Verify actual per-feature routes, spend, quality, oldest pending age and live score gaps. Do not substitute an unapproved model on failure.
5. If AI degrades, disable the workers and roll the hubs back to the base definition. For a routing regression, restore the last compatible Caddy definition, hostname settings and image, validate and recreate only the edge. Preserve certificate volumes. For schema incompatibility follow the separate backup restore procedure. Recheck the score cursor and public routing before reopening traffic.

### Before provisioning

Verify host capacity, disk encryption, clock synchronization, subnet conflicts, DNS and firewall policy against the authorized inventory. Check for existing volumes, service-specific overrides and off-host backups before treating a host as empty. Historical pre-launch checks cannot establish current readiness.

## Release gates

- Use the approved private full revision and a clean tracked archive. Verify the commit, CI, image tags and digest. The earlier checkpoint alone lacks migration 0007 and the generation overlay.
- On the existing Mumbai EC2 host verify two vCPUs, 8 GiB RAM, 2 GiB swap, encrypted 50 GiB gp3, Ubuntu 24.04, time sync and disk headroom. Measure actual memory, swap and daily growth before trusting the local results. Confirm a stable public IP and domain control.
- Quiesce writes, back up and rehearse restoration. Keep a compatible rollback image, settings and database snapshot. Apply through 0008 once, seed idempotently, check the activation cursors and start the writers and publisher before serving traffic.
- After authorization recheck both DNS names against that static IP and verify public HTTPS/WSS. Stop for an incorrect IPv6 route. Expose only Caddy for application traffic. Verify an incognito mobile session, signup, replay, predictions, chat and Ask.
- Keep AI disabled until access, language quality, throughput, quotas, spending limits, recovery and failure alerts pass. Verify real outputs and billed tokens independently. Repeat the 50-client and mixed measurements on the approved public URL. Check every receipt and stored interval across game rollover. Continue monitoring score age, backlog, spend and disk through the review period.

## Start or upgrade

Run the following Bash function in the new tracked release directory. Use a stable project name across upgrades. Keep `SETTINGS` pointing at the private file. Never print resolved Compose configuration, container environments, user data or request headers.

```bash
kb() {
  sudo docker compose --env-file "${SETTINGS:?}" -p "${PROJECT:?}" \
    -f compose.production.yaml -f compose.public.yaml "$@"
}
kb --profile tools config --quiet
kb build api-a
kb build caddy
kb run --rm --no-deps -T --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile
```

### Initialize or upgrade

Only after approval, start the private storage services. Verify the expected project and volumes before every write. If any prior data exists, first use the **previous** stack to quiesce writes and complete the [backup and isolated restore](#backup-restore-and-rollback) below. On a confirmed empty installation, secure the generated settings and recovery key separately, then back up the seeded database before starting play.

```bash
kb up -d --wait postgres redis
```

For upgrades, first review all schema changes, check available space, quiesce writes and make the backup below. Preserve the old release directory, image tags and configuration. Schedule downtime for incompatible changes. Stop Caddy before the APIs and stop both simulator processes and any generation workers before the publisher. Verify no other writer is active. Avoid automatic migration on a container restart.

```bash
kb run --rm -T migrate
kb run --rm -T tools
kb exec -T postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d krikbuzz <<'SQL'
BEGIN READ ONLY;
SELECT count(*) AS migrations, count(DISTINCT hash) AS distinct_hashes,
       bool_or(hash='d088429ded68368defeca03acae91798a58eb04688f94a4da8ef04d4076ffe6d') AS has_0007,
       bool_or(hash='dc98f5345149eb32788133a3fa063e5df3697eae425accedc4c3a32de5c7a8eb') AS has_0008
  FROM drizzle.__drizzle_migrations;
SELECT latest_seq, publish_after FROM matches WHERE id='demo';
SELECT feature, after_seq FROM ai_activation;
SELECT count(*) FROM pg_trigger WHERE tgrelid='ai_requests'::regclass
  AND tgname='count_usage' AND tgenabled='O';
COMMIT;
SQL
```

For the current schema require 9 migrations, 9 distinct hashes, the tracked 0007 and 0008 digests, one enabled usage trigger and one demo row. On a fresh seed expect both sequences to be zero and no activation rows. Stop on any mismatch. Verify the encrypted backup and isolated restore before continuing. Decide the generation boundary before starting play. The default first start skips all previous history. If separately approved to account for every ball from a new seed, pin both cursors now with the two `--activate` commands below and confirm zero. This records future work without starting inference. Reserve recovery capacity for the entire interval until activation.

```bash
# Only for an approved early boundary, once per feature
kb run --rm --no-deps -T tools node server/dist/ai-status.js --activate commentary
kb run --rm --no-deps -T tools node server/dist/ai-status.js --activate summary
```

Start the base services with AI off. Confirm both readiness responses, two increasing simulator sequences, no pending publications and the intended activation state before opening the edge.

```bash
kb up -d --no-build --wait --wait-timeout 90 api-a api-b simulator simulator-standby publisher
for hub in api-a api-b; do
  kb exec -T "$hub" node -e 'fetch("http://127.0.0.1:3000/api/ready").then(async r=>{if(!r.ok||(await r.json()).status!=="ready")process.exit(1)})'
done
kb exec -T simulator node server/dist/simulate.js --status
sleep 6
kb exec -T simulator node server/dist/simulate.js --status
kb run --rm --no-deps -T tools node server/dist/ai-status.js
```

### Open the public edge

Only after approving public traffic and certificate issuance, run the following from the same release.

```bash
kb up -d --no-build --wait --wait-timeout 90 caddy
kb ps
kb exec -T simulator node server/dist/simulate.js --status
```

From an approved external Node 24 host, check the edge without following redirects or disabling certificate validation. Use Bash with `set -eo pipefail` and the approved site name. Require a direct 308 in all three cases. Run the reconnect probe from the tracked release tree.

```bash
SITE=krikbuzz.in
path='/api/health?a=1&b=a%2Fb&b=2'
for url in "http://$SITE" "http://www.$SITE" "https://www.$SITE"; do
  result=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code} %{redirect_url}' "$url$path")
  test "$result" = "308 https://$SITE$path"
done
test "$(curl -fsS --max-time 10 "https://$SITE/api/health")" = '{"status":"ok"}'
test "$(curl -fsS --max-time 10 "https://$SITE/api/ready")" = '{"status":"ready"}'
node scripts/check-live.mjs "https://$SITE"
```

For the separately authorized latency trial synchronize both clocks and bound their offset before and after. Verify 50 simultaneous clients across both hubs, each receiving the same 50 consecutive committed deliveries through the final HTTP watermark. Compare immutable fields per sequence, recording later commentary independently. Require 2,500 receipts, no gaps, duplicates or inversions, every conservative live latency below one second and every persisted interval at most three seconds. Report p50, p95, p99 and maximum. Repeat with ten clients disconnected for 15 seconds across a rollover, verifying replay and resumed live traffic separately. The local `test:ws50` and Docker probe cannot measure this public path.

Stop at any failed command. The tool services exit after migration or idempotent seed. Caddy uses persistent data for ACME account and certificate state. Serve ports 80 and 443 only after DNS, public certificate issuance and traffic are approved. The first validation should include the exact health response, readiness, two advancing snapshots, an incognito scorecard and a WSS reconnect. Confirm both hub names in `X-Krikbuzz-Hub` on HTTP responses. Open two guest WSS sessions and check each hub’s active count in its logs. Resume from the last applied sequence and compare with HTTP history. With an approved test fan, verify signup, login, one open-over prediction and its settled leaderboard entry. Confirm that chat stays read-only. Verify persisted history and session validity after an authorized rolling hub restart. Performance on a public link needs a separately approved measurement.

For a controlled account, export `ACCOUNT_EMAIL`, `ACCOUNT_NAME` and `ACCOUNT_PASSWORD` from a private, temporary environment. Use a subshell with tracing off and a hidden prompt for the password. Pass only those variables through sudo and let the subshell exit immediately. Substitute `admin` only for an authorized operator. Do not share admin credentials with guests.

```bash
(
  set +x
  read -rp 'Account email? ' ACCOUNT_EMAIL
  read -rp 'Display name? ' ACCOUNT_NAME
  read -rsp 'Password? ' ACCOUNT_PASSWORD
  export ACCOUNT_EMAIL ACCOUNT_NAME ACCOUNT_PASSWORD
  sudo --preserve-env=ACCOUNT_EMAIL,ACCOUNT_NAME,ACCOUNT_PASSWORD docker compose \
    --env-file "${SETTINGS:?}" -p "${PROJECT:?}" -f compose.production.yaml -f compose.public.yaml \
    run --rm -T -e ACCOUNT_EMAIL -e ACCOUNT_NAME -e ACCOUNT_PASSWORD tools node server/dist/account.js fan
)
```

## Innings recap worker

Apply through migration 0008. The worker stays off by default. For separately approved continuous local use set `SUMMARY_PROVIDER=groq`, `SUMMARY_OPT_IN=yes`, a server-only key and `SUMMARY_MODEL=openai/gpt-oss-20b` or `openai/gpt-oss-120b`. Keep the common AI flag off. Run `npm.cmd run summaries`. This processes real local jobs. Use the [synthetic smoke checks](TESTING.md#ai-evaluation) for evaluation.

The development profile covers the latest eight completions within one hour and expired processing leases. A separately authorized `npm.cmd run summaries -- --seq 123` considers only final sequence 123 once. Check the ledger first. Monitor status, attempts and available time in `innings_summaries`. Alert on old pending jobs, expired claims and failures. Older pending jobs require separate review. Automatic workers cannot reclaim terminal jobs.

### Controlled recap recovery

After explicit approval, verify a fresh encrypted backup and restoration. Stop just the recap worker, drain reservations and check the provider ledger, both activation cursors, outstanding jobs and credit headroom. A restart cannot clear a permanent stop. Match any correction to the unique reservation and independently verified provider evidence. Change only the erroneous cooldown under the provider admission lock. Preserve the outcome, usage, all other limits and stops. Deny ambiguous matches. Recheck the ledger before re-enabling traffic.

Migration 0008 creates one empty retry table. Upgrade both hubs before publishing corrections. For continuous deployments, run the following **one at a time** with the approved AI overlay. Replace the variables with an independently reviewed final delivery and observed attempt count. Choose just one mode per job.

```sh
# One eligible pending job, or an expired processing lease
kb_ai run --rm --no-deps -T summary node server/dist/summarize.js --seq "$seq"
# One extra attempt for a terminal failure with one to three prior attempts
kb_ai run --rm --no-deps -T summary node server/dist/summarize.js --recover-failed "$seq" "$attempts"
```

Both require an existing activation boundary in continuous mode, run only after that boundary and use historical limits. A failed job needs an unoccupied, due row with no output and a terminal position. An expired or unsuccessful operator attempt remains spent. Inspect `summary_retry` alongside the reservation and job if interrupted. Never reset a counter. Verify the game, target, score, margin, three distinct highlights and evidence ranges against the original deliveries. Confirm one row per innings and a single ready publication on both hubs.

The normal continuous command can immediately drain older eligible jobs. To hold a backlog, override the worker command with `[node, server/dist/summarize.js, --live-after, "<cutoff>"]` using a reviewed numeric sequence captured at cutover. This temporary filter never changes the stored cursor. Keep it through restarts until the backlog is approved. For rollback after any correction, retain a reader that understands vacated failure positions. Leave the additive table intact.

The worker polls every five seconds with one database connection and a 30-second lease. The provider timeout defaults to ten seconds and cannot exceed 20. Transient failures wait at least ten then 40 seconds with jitter and respect longer cooldowns. Three attempts including lost calls exhaust a job. Permanent errors fail immediately. Budget denial defers a job for one minute without spending an attempt. Absolute defaults are one slot, one request and 4,000 tokens per minute, three requests and 12,000 tokens per day. Other feature shares remain unchanged. Every call must still fit both provider and model ceilings.

## Capacity and spending gates

Keep inference disabled until the owner approves account capacity and a spending ceiling. The [owner's 120-delivery run](TESTING.md#owner-run-granite-endurance) gave an early dashboard rate of 0.177 neurons per attempt. At a 2.5-second cadence that sample projected 6,117.12 neurons per day or 6,728.832 with 10% additional attempts. Under that assumption the remaining 3,271.168 of the [10,000 daily allocation](https://developers.cloudflare.com/workers-ai/platform/pricing/) must also cover other account usage and changes in prompt length. The provider resets at midnight UTC. Application checks use rolling windows. Use the longer sample and timeout stress estimate below for rollout decisions.

The following daily plan includes 10% additional attempts rounded up per route. Granite uses the public sample of 35,540 input and 2,576 output tokens across 428 deliveries. For the new prompts, assume input/output means of 250/40 for moderation, 450/160 for recaps and 700/100 for Ask. These are planning assumptions until a real check. Moderation and Ask make no automatic retries. Their allowance includes extra fan requests.

| Route               | Baseline requests/day | With allowance | Baseline tokens/day | With allowance |
| ------------------- | --------------------: | -------------: | ------------------: | -------------: |
| Granite commentary  |                34,560 |         38,016 |           3,077,778 |      3,385,556 |
| Groq 120B Ask       |                   132 |            146 |             105,600 |        116,800 |
| Groq 20B moderation |                   263 |            290 |              76,270 |         84,100 |
| Groq 20B recaps     |                   290 |            319 |             176,900 |        194,590 |
| Groq 20B combined   |                   553 |            609 |             253,170 |        278,690 |
| Groq organization   |                   685 |            755 |             358,770 |        395,490 |

The [Groq free limits](https://console.groq.com/docs/rate-limits) list 100 requests/day, 10 RPM, 8,000 TPM and 200,000 tokens/day per selected model. Both models exceed daily requests and 20B also exceeds daily tokens. Even moderation alone exceeds 100. A single fan can submit five messages in ten seconds. Five simultaneous reviews at the 1,778-unit fixture reservation need 8,890 units before any response settles. Daily counts alone cannot determine a peak minute or guarantee acceptance.

Use [the route profile](ops/ai-profile.example) with [the limits example](ops/ai-limits.example) only if the effective account permits these peaks after reserving for other applications. Keep settings identical across hubs and workers. For a smaller approved allowance, lower the corresponding limits together and recheck the workload. The table includes defaults for omitted feature fields.

| Rolling scope                                         | RPM |    RPD |     TPM |        TPD | Concurrent |
| ----------------------------------------------------- | --: | -----: | ------: | ---------: | ---------: |
| Cloudflare and commentary                             |  34 | 40,000 |  40,000 | 14,000,000 |          3 |
| Groq organization                                     |  60 |  1,700 | 120,000 |  2,500,000 |         13 |
| Groq 20B                                              |  48 |  1,300 |  85,000 |  1,500,000 |         10 |
| Moderation                                            |  45 |    900 |  65,000 |  1,000,000 |          9 |
| Recaps                                                |   2 |    400 |  15,000 |    500,000 |          1 |
| Groq 120B and Ask                                     |  10 |    400 |  30,000 |  1,000,000 |          3 |
| Historical work per provider, inside all other limits |   4 |  1,200 |  12,000 |    600,000 |          1 |

Granite needs 24 RPM on average, 26.4 with evenly spread additional attempts. Plan for at least 27 in a smooth minute and use the 34 RPM ceiling for jitter and recovery. With 38,016 calls, just 1,984 daily slots remain under 40,000. Historical requests also share a 1,200/day cap. A full hour of missed play produces about 1,440 jobs, so clearing the older portion can take more than a day. Recovery leaves 10% minute headroom and a slot where the scope has more than one. It does not reserve daily headroom.

The commentary worker has two lanes, an eight-second timeout, a 30-second lease and three total automatic attempts with jittered waits of 3–6 and 12–24 seconds. A permanently slow eight-second response in both lanes would supply only 15 RPM. The recap worker has one lane, a ten-second timeout, a 30-second lease and three attempts with 10–12 and 40–42 second waits. Ask gets five seconds and moderation four, with no automatic API retries. Rate limits can extend waits. A provider-wide Groq 429 can pause both models. It cannot pause Granite or the writer. A provider-specific credential failure persists until operator recovery. Lost responses can occupy a slot for 30 seconds and cost the full reservation for 24 hours.

At published [Granite](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/), [20B](https://console.groq.com/docs/model/openai/gpt-oss-20b) and [120B](https://console.groq.com/docs/model/openai/gpt-oss-120b) rates, daily gross estimates are 7.21 and 9.37 US cents for Cloudflare and Groq respectively, or 7.93 and 10.34 cents with the allowance. Keep rolling guards at `KB_CF_CENTS=10` and `KB_GROQ_CENTS=15`. Allowances and provider invoices are separate. At the observed 428-ball rate, Granite would use about 7,192 neurons with the allowance. Other traffic shares the daily free allocation.

For stress planning replace three chat reviews, four recaps and two questions in that allowance with unknown responses reserved at 2,400, 3,000 and 6,000 units respectively. Those nine calls consume 31,200 units at output prices. Groq then counts 421,780 units and 11.75 cents/day. At a sustained 36.05 days this projects $4.24, including $3.64 over a full 31-day month. Check organization-wide headroom and billing restrictions before each rollout. For Granite, the 26 December sample from first play at 17:21:00.682 through the 18:18:50 UTC check covered 1,388 successful lines and 12 unknown-usage timeouts across 1,400 attempts (0.857%). The application valued 115,402 known input and 8,338 output tokens at $0.002895690. The 8,879 retained units across those timeouts (739.92 mean, maximum unavailable) added $0.000994448 of exposure. The historical ledger estimate was $0.003890138 including unknowns. This is neither a monthly projection nor an invoice. Recheck live reservations before any release.

The same sample projects 9.69 cents for 34,560 delivered lines using the cost per successful line, including associated timeouts. For a scenario with 38,016 total attempts, divide the combined exposure by 1,400 attempts instead. That gives 10.56 cents before enforcement. Do not add the timeout reservations again. At that mix roughly 35,988 attempts fit. Reconcile the rolling window, tail latency and retry causes before considering a narrow change to historical admission or pacing. Preserve unknown charges and all existing limits.

Historical cost scenarios describe particular request mixes. Compare point-in-time rolling estimates with provider records only after aligning scopes, filters and reset boundaries. Keep account readings private. The ledger includes active and unresolved reservations. It cannot establish invoice totals or remaining organization credit.

Over 37 full days the guards correspond to $3.70 and $5.55 before credits, taxes and any external charges. Require a separate total budget, provider-side controls where available and daily reconciliation. Leave paid overage and automatic funding off. Alert at 75% and 90% of each effective ceiling and on the first unknown usage, quota rejection, abnormal queue age or missing line. Pause the affected route on unexplained burn. No alerts or provider billing controls are provisioned here.

## Production AI activation

The base stack starts without a provider. For a local check run `npm.cmd run test:production-ai` **separately** from `npm.cmd run test:production`. The first combines both overlays in a disposable project, uses generated dummy files, mounts a test-only fetch interceptor and makes the inference network internal. The normal rehearsal exercises disabled behavior. Neither check authorizes a provider call.

Before any real activation, verify the account, rate limits, data policy, model availability and spending authorization. Start with the [bounded paired check](TESTING.md#paired-commentary-evaluation). Obtain separate approval for sustained verification. Keep usage below the effective limits on the account, including unrelated services. A daily application ceiling is an estimate and cannot stop a provider from billing a request already in progress.

1. Upgrade all processes together through migration `0007_ai_capacity`. It builds 15-minute totals and installs a trigger. Back up first and allow time for the index and ledger scan. Do not run pre-0007 and new admission code together. Then apply additive migration `0008_summary_retry` before the updated workers.
2. Make private files **outside the checkout**. Copy [the split-provider example](ops/ai-limits.example) to a limits file and adjust after measurement. Limit that file to the reviewed rate and concurrency variables. Each process must use the same file. Keep the development example separate. The example reserves Groq for moderation, Ask and summaries. A Groq commentary deployment needs increased Groq and 20B limits as well as a higher approved spend.
3. Put only the Groq credential in one runtime file and the selected commentary credential in a second. Give the container's UID 1000 read access, restrict the containing directory and check the mounts without printing their contents. Keep environment settings, keys, backups and logs outside Git and build contexts. Never pass key values to Compose interpolation. The API cannot use a credential from the browser.
4. In the protected settings file add absolute paths `KB_LIMITS_FILE`, `KB_GROQ_FILE`, `KB_COMMENTARY_FILE`. Set positive rolling 24-hour ceilings `KB_GROQ_CENTS` and `KB_CF_CENTS` in US cents. Both are required. Only after approval set `KB_AI_APPROVAL=yes`. The Groq file serves both hubs and the recap worker. The commentary container gets only the second file.
5. Choose `KB_ASK_PROVIDER` and `KB_MODERATION_PROVIDER` independently as `off` or `groq`. For Workers AI set `KB_COMMENTARY_PROVIDER=cloudflare`, `KB_COMMENTARY_MODEL=@cf/ibm-granite/granite-4.0-h-micro`, `KB_CF_ACCOUNT` to the account ID and `KB_COMMENTARY_TOKENS=16`. For Groq use `groq`, `openai/gpt-oss-20b` and 128. The commentary and summary profiles enable the two workers independently. Omitting both leaves only the API features.
6. On the same release, project and settings as the base stack, append `-f compose.ai.yaml --profile commentary --profile summary` to the Compose options before the subcommand. Below, `kb_ai` denotes this variant of the `kb` wrapper. Verify `kb_ai config --quiet`. Rolling restart each API with `kb_ai up -d --no-deps --no-build --wait api-a` then `api-b`. Verify readiness after each. Start the approved workers with `kb_ai up -d --no-deps --no-build --wait commentary summary`. Check the status command below. Check Caddy routing, the live sequence, chat status codes and a grounded question.
7. Disable with `kb_ai stop commentary summary`, then recreate each hub in turn using the **base** wrapper and `up -d --no-deps --no-build --wait --force-recreate` followed by its service name. Remove the opt-in settings after rollback. Leave both simulators, storage, Caddy and the publisher running. Clients on a replaced hub reconnect. Monitor the first full minute of new deliveries. Stopped workers retain their activation boundaries.

The extra bridge permits outbound access for the two APIs and enabled generation processes. The code fixes the HTTPS endpoints, disallows redirects and restricts the models. The bridge itself does not filter destinations. Only Caddy publishes host ports. PostgreSQL and Redis remain on internal storage. Use host egress policy if a network-level destination restriction is required. Worker restarts are limited to five consecutive startup failures. A stopped worker requires operator action, including after host restart. A heartbeat measures the polling loop. HTTP health measures the API process, readiness checks storage and subscriptions, and queue and ledger diagnostics show degraded inference independently.

For example, define the companion wrapper in the same Bash session after choosing the profiles.

```bash
kb_ai() {
  sudo docker compose --env-file "${SETTINGS:?}" -p "${PROJECT:?}" \
    -f compose.production.yaml -f compose.public.yaml -f compose.ai.yaml \
    --profile commentary --profile summary "$@"
}
```

Run the following only after the separate inference and spending approval. Check both the actual approval value and limits file privately before rolling the hubs. An explicit recreation ensures the services read updated secret files. Stop on any loss of readiness.

```bash
kb_ai config --quiet
for hub in api-a api-b; do
  kb_ai up -d --no-deps --no-build --wait --force-recreate "$hub"
  kb_ai exec -T "$hub" node -e 'fetch("http://127.0.0.1:3000/api/ready").then(async r=>{if(!r.ok||(await r.json()).status!=="ready")process.exit(1)})'
done
kb_ai up -d --no-deps --no-build --wait commentary summary
kb run --rm --no-deps -T tools node server/dist/ai-status.js
```

Confirm both persisted boundaries and count unfinished pre-activation rows separately. Check commentary by sequence after the next ball, a grounded Ask reply and unsupported refusal, moderation 201/422 and cross-hub 429, and three cited recap highlights after an innings. Compare ledger routes and reported usage with provider dashboards. For an AI rollback use the following with the same project and unchanged database. Verify guest scores and read-only chat after each hub returns.

```bash
kb_ai stop commentary summary
for hub in api-a api-b; do
  kb up -d --no-deps --no-build --wait --force-recreate "$hub"
done
kb exec -T simulator node server/dist/simulate.js --status
```

## Commentary worker

Use `npm.cmd run ai:status` locally or `kb run --rm --no-deps -T tools node server/dist/ai-status.js` for both queues and the 24-hour ledger. These commands make no inference requests. Watch pending and failed counts, oldest unresolved seconds, active and expired claims, attempts, unknown usage, historical outcomes, and cooldowns. The status report includes unresolved rows before activation. For details about one generation correlate the ownership UUID with the request ledger while the claim is active.

- First continuous startup pins a separate boundary per feature under the match lock. Only **later** deliveries or innings completions enter automatic processing. Restarting retains that boundary. To mark an earlier approved start immediately before play, run the status command with `--activate commentary` or `--activate summary` once. Verify the returned sequence. There is no reset switch.
- Live work takes priority. One of the two commentary lanes may recover older eligible work, oldest due first. After a transient failure the three total attempts use delayed retries with jitter and respect longer provider cooldowns. A 30-second lease fences each response. Missing usage retains the full reservation. The independent recap worker also tries older eligible innings when live work permits.
- To process a specific pre-activation commentary item, first inspect its facts, unresolved status, retry time and estimated cost. With explicit approval use `kb_ai run --rm --no-deps -T commentary node server/dist/commentate.js --seq 123`. A continuous recap worker requires a final sequence strictly after its saved activation boundary even for an explicit `--seq` or `--recover-failed` request. Each invocation can issue at most one request. The shared recovery budget and cooldown still apply. Recheck status before any further authorization.
- Once the cause of a terminal commentary failure is fixed, the status command with `--retry-failed 123` authorizes one more attempt for that failed delivery. This can cause a running worker to spend immediately when the delay expires. Completed rows and repeat approvals are refused. For older pre-activation rows the single-sequence command is still necessary. A failed recap needs investigation. Do not clear ownership, delete accounting entries or reset counters by hand.

Inspect structured inference records for model, feature, latency, reservation, known token counts and outcome. Alert on failures, growing unresolved counts, expired claims, repeated denials or old pending lines. Inspect `ai_requests` before changing limits. Preserve at least 24 hours of accounting plus every active cooldown, retain completion positions with ball history and budget storage for both tables. Automatic pruning is absent. A quota denial leaves pending work untouched and moderation fails closed. HTTP 429 pauses the provider for at least a minute. [Groq response headers](https://console.groq.com/docs/rate-limits) can extend cooldowns. Auth failures stop all calls to that provider and permanent configuration errors stop that model. These stops persist as infinite cooldowns across restarts. After fixing the cause and obtaining authorization, have the database operator clear only the affected infinite cooldowns by reservation ID, keeping all accounting rows. Stop workers with SIGTERM and allow time for cancellation and a final database write. Recheck pending work after any ambiguous shutdown.

## Monitor and recover

### Daily checks during continuous play

1. Check public health, readiness and advancing `demo` sequences from outside the host. Check both hubs, both simulators, the publisher, storage and both generation workers. Compare the maximum interval between successive stored balls with 3,000 ms, including transitions. Inspect hub status samples for database waiters, slow clients and Redis disconnects. Check disk, memory, swap, restart counts and clock synchronization. A daily check supplements frequent progress checks.
2. Read `kb run --rm --no-deps -T tools node server/dist/ai-status.js`. Compare ready commentary with deliveries and ready recaps with completed innings. Track pending age, terminal jobs, retries, unknown usage and provider cooldowns separately. Look for rising latency or a shrinking daily request allowance. The recap cap counts individual attempts, including rejected answers. A healthy worker can still have failed jobs.
3. Reconcile the last 24 hours of ledger estimates with actual account usage, provider reset times, monthly headroom and dashboard alerts. Include unrelated usage. Check the first unknown charge or rate error immediately. Keep ceilings fixed. A credential or configuration stop needs a reviewed operator fix. Never reset a boundary or clear the ledger to restart inference.
4. Take and verify a fresh encrypted off-host snapshot. Retain earlier known-good copies. Record the release, capture time, sequence and checksums separately. This procedure creates no schedules.

### Pause inference or end the review

Use the original project, verified images and protected base settings. Where opt-in fields are separate, pass the second protected environment file to the AI wrapper **after** the base file. Keep the base wrapper independent. Check both with `config --quiet`. For a single generation failure, stop just the affected worker if necessary. For a full pause, including at the end of the authorized review on 31 January 2027 IST, stop both workers and follow the rolling base-hub rollback above. Check readiness after **each** hub before replacing the next. Confirm chat is read-only, Ask is unavailable and new ledger reservations cease once in-flight calls drain. Verify the public score and replay continue for at least one minute. Securely retain the opt-in files outside the release for recovery. Require fresh authorization before resuming. No timed shutoff is installed.

- Check `kb ps`, `kb stats --no-stream`, `df -h` and `sudo docker system df`. Keep space for database growth, WAL, Redis append-only rewrites, a restore, old release images and logs. Monitor both free bytes and inodes. At 2.5 seconds per ball the history grows by about 34,560 deliveries daily. Measure actual database size with `SELECT pg_size_pretty(pg_database_size(current_database()));` and forecast from the daily change.
- Review recent logs privately with `kb logs --since 10m --tail 100 simulator simulator-standby publisher api-a api-b caddy`. The local log driver rotates three 10 MB files per service. Look for delayed ticks, retry counts, pool timeouts, disconnected subscriptions, slow readers and publication lag. HTTP health measures only the responding process. Readiness includes PostgreSQL and Redis. A 503 during Redis loss is intentional.
- Check the committed cursor and age every few seconds. Alert on gaps over three seconds and a growing publication backlog. Review pending commentary before enabling any inference. Run the query below with `kb exec -T postgres psql -X -U postgres -d krikbuzz`. The worker health checks watch progress in tmpfs and can lag a short stall. Health status alone does not restart a hung process or page an operator.
- For a stall, inspect the simulator status, PostgreSQL locks, logs, disk, CPU and checkpoint errors. Resolve the cause before restarting the affected simulator. Restart only one at a time. Never adjust the sequence, clear the scorecard or start an extra writer. For backlog, inspect Redis availability and the publisher first. Restore the service, watch the backlog drain and leave publication markers intact. A failed hub can be restarted separately. Expect clients to reconnect from their last applied sequence.
- After a host reboot check Docker, `kb ps`, clock, volumes, readiness, both hub names, advancing deliveries and the backlog. Services use `unless-stopped`. Explicitly stopped containers may require `kb up -d --no-build --wait`. A long pause resumes with one due delivery, without generating a burst.

```sql
SELECT latest_seq, clock_timestamp() - last_ball_at AS age,
  (SELECT count(*) FROM balls b WHERE b.match_id = m.id
    AND b.seq > m.publish_after AND b.published_at IS NULL) AS backlog,
  (SELECT min(created_at) FROM balls b WHERE b.match_id = m.id
    AND b.commentary_status = 'pending') AS oldest_pending
FROM matches m WHERE id = 'demo';
```

## Backup, restore and rollback

During live play, counts from two wall-clock reads can diverge. Start a read-only repeatable-read PostgreSQL transaction, set UTC, export the snapshot with `pg_export_snapshot()` and collect the migration hashes, trigger, counts, scorecard, sequence, chat positions, queue states, activation boundaries and accounting totals in that transaction. In a second connection to the same database stream `pg_dump -Fc --no-owner --no-acl --snapshot="$SNAPSHOT"` to the verified recipient. Keep the exporter open through the dump and close it promptly. Bound transaction and lock waits. A broken pipeline invalidates the capture.

Use new owner-only destinations. Encrypt base settings, opt-in settings, limits and each provider file separately. Verify remote and local ciphertext digests against a manifest pinned at capture before decrypting. Keep the private key off the server. Stream the dump into a fresh isolated database with matching roles and compare to the exported snapshot. Confirm the runtime role can read and roll back a change there. Keep the original seed backup separate. Check space and memory before each restore as the ledger and delivery history grow. The encryption and recovery tools are operator-specific. The following GPG example is an alternative for a separately verified recipient.

Use a restricted directory outside the build context. Take a consistent logical dump at least daily and before each migration. The backup contains private account and chat records. In Bash, with a verified encryption recipient and recovery key held separately, use the following example. Verify each exit code and the encrypted copy before treating the backup as available.

```bash
set -eo pipefail
sudo -v
umask 077
install -d -m 700 "${STATE_DIR:?}/backups"
archive="${STATE_DIR:?}/backups/$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
kb exec -T postgres pg_dump -U postgres -Fc --no-owner --no-acl krikbuzz |
  gpg --encrypt --recipient "${BACKUP_RECIPIENT:?}" --output "$archive"
(cd "$(dirname "$archive")" && sha256sum "$(basename "$archive")" > "$(basename "$archive").sha256")
```

An encrypted root volume and a copy on the same instance share a failure domain. For an existing private off-host destination, pull the encrypted archive and checksum over verified SSH from an operator-controlled machine. Use public-key encryption on the host and keep the decryption key off it. Check the downloaded digest against the original with `Get-FileHash -Algorithm SHA256` in PowerShell. For a portable checksum file, generate and check it from the backup directory using the archive basename. Verify decryption and a full restore in isolation. Keep seven daily and four weekly verified copies off-host if space allows, plus a pre-upgrade copy until rollback closes. Retain the latest two verified copies on host subject to capacity. Rotate only after verifying the replacement and checking retention holds. No S3 bucket, snapshot or IAM role is required for this approach. Record the revision, schema version, backup time and last observed sequence. Daily dumps alone can lose up to a day of writes. Tighter objectives require more frequent backups or WAL archiving. No scheduled transfer or alert service is included.

Restore first to a **fresh project** with a distinct project name and new volumes. Use the matching release and an isolated PostgreSQL instance of a compatible major version. The example starts only PostgreSQL and the simulator on the storage network. Prefer a separate isolated recovery machine. Stop if the chosen project, volumes or subnet conflict with an existing deployment. Preserve all volumes. The example assumes the same Bash error handling, a trusted archive and access to the recovery key on the isolated machine.

```bash
restore_stack() {
  sudo docker compose --env-file "${SETTINGS:?}" -p "${FRESH_PROJECT:?}" -f compose.production.yaml "$@"
}
restore_stack up -d --wait postgres
(cd "$(dirname "$archive")" && sha256sum --check "$(basename "$archive").sha256")
gpg --decrypt "$archive" | restore_stack exec -T postgres pg_restore --exit-on-error \
  --no-owner --no-acl --role=krikbuzz_owner -U postgres -d krikbuzz
restore_stack run --rm -T migrate
restore_stack run --rm -T tools
restore_stack up -d --no-build --wait simulator
restore_stack exec -T simulator node server/dist/simulate.js --status
restore_stack stop simulator
```

Check migration history, user and pick counts, chat positions, latest sequence, ordered ball count and scorecard against the backup. Confirm the next committed delivery resumes the restored game. Treat a drill that advanced play as disposable. For real recovery use a fresh restore and an empty replacement Redis volume or fresh namespace. Rate-limit history may reset. Do not publish a restored history under newer browser cursors without reconciling lost writes, invalidating stale sessions where necessary and requesting a fresh page load.

For a compatible application rollback, stop traffic and writers, select the previous release directory and image tag with the same project and secrets, then run `kb up -d --no-build --wait`. Verify the schema, score, next sequence and reconnect before reopening traffic. If the old binaries cannot use the current schema, keep traffic stopped, preserve the failed database and restore the last compatible backup separately. Reconcile newer writes and approve the recovery point before switching projects or DNS. Never overwrite the only copy or use volume deletion as rollback.
