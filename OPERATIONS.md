# Single-host operations

The production stack targets Ubuntu 24.04 LTS with Docker Engine, the [Compose v2 or v5 plugin](https://docs.docker.com/compose/intro/history/) and a direct DNS record. Two hubs share one machine. Losing that host stops every service. There is no deployed endpoint or measured host capacity yet.

## Rehearse on a development machine

With Node 24, npm 11, local Linux containers and Chromium installed, use PowerShell from the repository root.

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run test:production
```

For installed Edge, set `$env:PLAYWRIGHT_CHANNEL = 'msedge'` instead of installing Chromium. Keep other benchmarks idle. Reserve loopback ports 18080 and 18443 and the unused Docker subnet 172.30.239.0/28. The runner builds both images, generates random credentials, creates fresh projects, exercises outages and restores a dump in memory. It removes only its own test projects and volumes on exit. A hard interruption may leave `kbtest…` resources. Identify their Compose labels and volumes before any cleanup.

Only the rehearsal overlay publishes these two loopback ports. Caddy uses its internal CA for localhost. The Node clients trust that particular CA and check the name. A temporary browser pins the verified leaf public key. No system trust store changes. See [test scope and measurements](TESTING.md).

## Check the existing EC2 host

Use strict SSH host verification, an existing local identity and no agent forwarding. Check the instance ID, region and zone against the approved target. Inspect `ip route`, `ss -lnt`, `df -h /`, `free -h`, `timedatectl`, `sudo ufw status verbose` and `systemctl --failed`. Confirm the Elastic IPv4 association and the security group separately in EC2 before activation. Restrict SSH to the administrative source. Only Caddy needs inbound TCP 80 and 443 for the application. Review IPv6 separately.

Use `sudo docker` on a host with sudo-based administration. Inspect `ps -a`, `volume ls`, `network ls` and the IPAM configuration of existing networks. Check for collisions with the API bridge `172.30.239.0/28`, including VPN and VPC routes. Changing it also requires changing the exact peer address in the API validator, Compose and tests. Avoid publishing storage and API ports even with a firewall. [Docker can divert published traffic before UFW filtering](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw).

Keep the following directories under the deployment user's home, owned by that user with mode 0700. Check ownership and reject symlinks before reusing paths.

- `~/.krikbuzz/incoming/` holds checked archives and their checksums.
- `~/.krikbuzz/releases/<full-commit>/` holds a separate tracked tree per release. Retain the previous compatible release and image tags for rollback.
- `~/.krikbuzz/.env.production` is a private 0600 file generated only after hostname approval.
- `~/.krikbuzz/backups/` stages encrypted copies. `~/.krikbuzz/scripts/` is reserved for reviewed host maintenance jobs. Use the versioned tools in each release's `ops/` for setup.

## Prepare a release

Check `sudo docker version`, `sudo docker compose version`, `sudo docker buildx version` and `systemctl is-enabled docker`. Restrict Docker access like root access. Build each target separately on a small host and avoid building during live play or benchmarks. Watch CPU, swap, free space and build-cache growth. No CPU or memory limits are assumed.

Export only a reviewed, verified Git revision on the development machine. For example, after checking `git status -sb`, `git rev-parse HEAD` and the tracked names, use `git archive --format=tar -o ../release.tar HEAD`. Verify a SHA-256 checksum at both ends. Transfer only this archive over approved SSH and extract into a new empty release directory. No repository login, working directory, `.env`, backup or cloud key belongs in it.

Compare `tar -tf` with `git ls-tree -r --name-only` before transfer. Use SFTP or SCP with strict host verification. On the host check `sha256sum` against the locally recorded digest before extraction. Create the revision directory with `mkdir -m 700` without `-p` so an existing release stops the operation. Extract as the deployment user with `tar --no-same-owner --same-permissions -xf "$ARCHIVE" -C "$RELEASE"` for the verified Git archive. Keep the non-executable PostgreSQL initialization script readable by the container user (0644). Do not use a recursive permission change. Check the extracted tree against the archive.

## Activation inputs

A custom domain or a free DNS hostname can work if the operator controls the record, renewal and certificate issuance. Use a bare lowercase DNS name with ordinary ASCII labels and an alphabetic suffix. Do not use a URL, wildcard, port, forwarding service or additional HTTP proxy. Check provider renewal rules, CAA restrictions and shared-domain certificate limits. Record the current DNS values and TTL. With authorization, set the host's A record to the associated Elastic IPv4 using the authoritative DNS provider. Resolve it from independent resolvers and check for a conflicting CNAME or stale AAAA before starting [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https).

The generator sets `KB_HOST`, `KB_RELEASE`, `KB_NAMESPACE`, `KB_POSTGRES_PASSWORD`, `KB_OWNER_PASSWORD`, `KB_DB_PASSWORD` and `KB_JWT_SECRET`. Redis is unauthenticated within the isolated storage network. Do not attach untrusted clients. The SPA uses same-origin `/api` and `/ws` without separate origin or endpoint variables. The two APIs share the signing key and issue 30-minute sessions. The base stack fixes `AI_ENABLED=false` and `CHAT_MODERATION_PROVIDER=off`. Leave provider credentials out of the release and generated settings. See [production AI activation](#production-ai-activation) for the separately approved overlay and private runtime files.

Keep a private configuration directory outside all releases. From the release directory, on first installation only, generate a new file with Node 24. Set `SITE` to the bare public hostname and `REV` to the verified revision first. Use a separate, restricted shell without inherited `KB_*` overrides. The example uses the same Node image as the application build.

```bash
set -eo pipefail
umask 077
install -d -m 700 "$HOME/.krikbuzz"
export SETTINGS="$HOME/.krikbuzz/.env.production"
sudo docker run --rm --network none --user "$(id -u):$(id -g)" \
  -v "$PWD/ops/configure.mjs:/configure.mjs:ro" -v "$HOME/.krikbuzz:/private" \
  node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 \
  node /configure.mjs /private/.env.production "${SITE:?}" "${REV:?}"
```

The generator refuses to overwrite a file. It generates independent 32-byte hexadecimal secrets for bootstrap, migrations, runtime and signing, plus a shared namespace. Back up this file separately under encryption. For later releases retain the file and change only `KB_RELEASE` to the new verified tag. PostgreSQL initializes roles only on an empty volume. Replacing a password in Compose alone cannot rotate an existing database role. Changing the signing key invalidates sessions and changes rate-limit keys.

The internal API bridge assigns dynamic addresses only from 172.30.239.8/29 within 172.30.239.0/28. Caddy must retain 172.30.239.2 even when both hubs start first. Check the effective IPAM range and the actual network after an upgrade. Plan network recreation during the maintenance window if an older bridge still uses the entire subnet. Preserve all data volumes.

### Canonical site and selected AI profile

The owner reports an existing m7i-flex.large in Mumbai with an associated Elastic IP, Ubuntu 24.04, Docker and Compose, two vCPUs, 8 GiB RAM and 50 GiB encrypted gp3. The owner completed registrar verification and checked both DNS names against the intended address. Ports 80 and 443 were unreachable before launch. These are owner observations. No production connectivity or firewall state is inferred from a local rehearsal.

1. After separate authorization, pin the new reviewed revision. Use the existing release archive, backup and restore steps below. Check both DNS records, stale AAAA records and CAA, the associated static IP, inbound 80/443, host firewall, time, disk and available memory. Use `KB_HOST=krikbuzz.in` in private settings without a prefix, scheme or port. The alias derives from the same value. Never set the rehearsal redirect port in the public overlay.
2. From that release use the `kb` wrapper below. Run `kb --profile tools config --quiet`, build the two images and run `kb run --rm --no-deps -T --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile`. Keep the previous revision, images and compatible settings. Stop if validation fails. Apply through 0007, confirm eight distinct migrations, seed idempotently and verify both hubs and the simulator before starting Caddy.
3. Caddy manages certificates for both names with persistent data and config volumes. HTTP on either name and HTTPS on the alias issue 308 directly to the primary HTTPS URL with the original path and query. Use the primary hostname for WSS. Expose no other application ports. After authorization, verify certificate chains for both names, all three redirects including repeated encoded parameters, exact health, readiness, WSS replay, 50-client load and mobile fan flows.
4. Keep inference disabled for the initial checks. For the separately approved AI phase, merge [the selected route settings](ops/ai-profile.example) into the protected file and follow [AI activation](#production-ai-activation). Keep budget approval and secret mounts separate. Verify actual per-feature routes, spend, quality, oldest pending age and live score gaps. Do not substitute an unapproved model on failure.
5. If AI degrades, disable the workers and roll the hubs back to the base definition. For a routing regression, restore the last compatible Caddy definition, hostname settings and image, validate and recreate only the edge. Preserve certificate volumes. For schema incompatibility follow the separate backup restore procedure. Recheck the score cursor and public routing before reopening traffic.

## Release gates

- Use the approved private full revision and a clean tracked archive. Verify the commit, CI, image tags and digest. The earlier checkpoint alone lacks migration 0007 and the generation overlay.
- On the existing Mumbai EC2 host verify two vCPUs, 8 GiB RAM, 2 GiB swap, encrypted 50 GiB gp3, Ubuntu 24.04, time sync and disk headroom. Measure actual memory, swap and daily growth before trusting the local results. Confirm a stable public IP and domain control.
- Quiesce writes, back up and rehearse restoration. Keep a compatible rollback image, settings and database snapshot. Apply through 0007 once, seed idempotently, check the activation cursors and start the writers and publisher before serving traffic.
- After authorization recheck both DNS names against that static IP and verify public HTTPS/WSS. Stop for an incorrect IPv6 route. Expose only Caddy for application traffic. Verify an incognito mobile session, signup, replay, predictions, chat and Ask.
- Keep AI disabled until access, language quality, throughput, quotas, spending limits, recovery and failure alerts pass. Verify real outputs and billed tokens independently. Repeat the 50-client and mixed measurements on the approved public URL. Check every receipt and stored interval across game rollover. Continue monitoring score age, backlog, spend and disk through the review period.

## Start or upgrade

Run the following Bash function in the new tracked release directory. Use a stable project name across upgrades. Keep `SETTINGS` pointing at the private file. Never print resolved Compose configuration, container environments, user data or request headers.

```bash
kb() {
  sudo docker compose --env-file "${SETTINGS:?}" -p krikbuzzprod \
    -f compose.production.yaml -f compose.public.yaml "$@"
}
kb --profile tools config --quiet
kb build api-a
kb build caddy
kb run --rm --no-deps -T --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile
```

### Initialize or upgrade

Only after approval, start the private storage services. Verify the expected project and volumes before every write.

```bash
kb up -d --wait postgres redis
```

For upgrades, first review all schema changes, check available space, quiesce writes and make the backup below. Preserve the old release directory, image tags and configuration. Schedule downtime for incompatible changes. Stop Caddy before the APIs and stop both simulator processes and any generation workers before the publisher. Verify no other writer is active. Avoid automatic migration on a container restart.

```bash
kb run --rm -T migrate
kb run --rm -T tools
kb up -d --no-build --wait --wait-timeout 90 api-a api-b simulator simulator-standby publisher
kb exec -T simulator node server/dist/simulate.js --status
```

### Open the public edge

Only after approving public traffic and certificate issuance, run the following from the same release.

```bash
kb up -d --no-build --wait --wait-timeout 90 caddy
kb ps
kb exec -T simulator node server/dist/simulate.js --status
```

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
    --env-file "${SETTINGS:?}" -p krikbuzzprod -f compose.production.yaml -f compose.public.yaml \
    run --rm -T -e ACCOUNT_EMAIL -e ACCOUNT_NAME -e ACCOUNT_PASSWORD tools node server/dist/account.js fan
)
```

## Innings recap worker

Apply through migration 0007. The worker stays off by default. For separately approved continuous local use set `SUMMARY_PROVIDER=groq`, `SUMMARY_OPT_IN=yes`, a server-only key and `SUMMARY_MODEL=openai/gpt-oss-20b` or `openai/gpt-oss-120b`. Keep the common AI flag off. Run `npm.cmd run summaries`. This processes real local jobs. Use the [synthetic smoke checks](TESTING.md#ai-evaluation) for evaluation.

The development profile covers the latest eight completions within one hour and expired processing leases. A separately authorized `npm.cmd run summaries -- --seq 123` considers only final sequence 123 once. Check the ledger first. Monitor status, attempts and available time in `innings_summaries`. Alert on old pending jobs, expired claims and failures. Older pending jobs require separate review. Terminal states cannot be reclaimed.

The worker polls every five seconds with one database connection and a 30-second lease. The provider timeout defaults to ten seconds and cannot exceed 20. Transient failures wait at least ten then 40 seconds with jitter and respect longer cooldowns. Three attempts including lost calls exhaust a job. Permanent errors fail immediately. Budget denial defers a job for one minute without spending an attempt. Absolute defaults are one slot, one request and 4,000 tokens per minute, three requests and 12,000 tokens per day. Other feature shares remain unchanged. Every call must still fit both provider and model ceilings.

## Production AI activation

The base stack starts without a provider. For a local check run `npm.cmd run test:production-ai` **separately** from `npm.cmd run test:production`. The first combines both overlays in a disposable project, uses generated dummy files, mounts a test-only fetch interceptor and makes the inference network internal. The normal rehearsal exercises disabled behavior. Neither check authorizes a provider call.

Before any real activation, verify the account, rate limits, data policy, model availability and spending authorization. Start with the [bounded paired check](TESTING.md#paired-commentary-evaluation). Obtain separate approval for sustained verification. Keep usage below the effective limits on the account, including unrelated services. A daily application ceiling is an estimate and cannot stop a provider from billing a request already in progress.

1. Upgrade all processes together through migration `0007_ai_capacity`. It builds 15-minute totals and installs a trigger. Back up first and allow time for the index and ledger scan. Do not run the old and new admission code together.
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
  sudo docker compose --env-file "${SETTINGS:?}" -p krikbuzzprod \
    -f compose.production.yaml -f compose.public.yaml -f compose.ai.yaml \
    --profile commentary --profile summary "$@"
}
```

## Commentary worker

Use `npm.cmd run ai:status` locally or `kb run --rm --no-deps -T tools node server/dist/ai-status.js` for both queues and the 24-hour ledger. These commands make no inference requests. Watch pending and failed counts, oldest unresolved seconds, active and expired claims, attempts, unknown usage, historical outcomes, and cooldowns. The status report includes unresolved rows before activation. For details about one generation correlate the ownership UUID with the request ledger while the claim is active.

- First continuous startup pins a separate boundary per feature under the match lock. Only **later** deliveries or innings completions enter automatic processing. Restarting retains that boundary. To mark an earlier approved start immediately before play, run the status command with `--activate commentary` or `--activate summary` once. Verify the returned sequence. There is no reset switch.
- Live work takes priority. One of the two commentary lanes may recover older eligible work, oldest due first. After a transient failure the three total attempts use delayed retries with jitter and respect longer provider cooldowns. A 30-second lease fences each response. Missing usage retains the full reservation. The independent recap worker also tries older eligible innings when live work permits.
- To process a specific pre-activation item, first inspect its facts, unresolved status, retry time and estimated cost. With explicit approval use `kb_ai run --rm --no-deps -T commentary node server/dist/commentate.js --seq 123` or `kb_ai run --rm --no-deps -T summary node server/dist/summarize.js --seq 123` for a final sequence. Each invocation can issue at most one request. The shared recovery budget and cooldown still apply. Recheck status before any further authorization.
- Once the cause of a terminal commentary failure is fixed, the status command with `--retry-failed 123` authorizes one more attempt for that failed delivery. This can cause a running worker to spend immediately when the delay expires. Completed rows and repeat approvals are refused. For older pre-activation rows the single-sequence command is still necessary. A failed recap needs investigation. Do not clear ownership, delete accounting entries or reset counters by hand.

Inspect structured inference records for model, feature, latency, reservation, known token counts and outcome. Alert on failures, growing unresolved counts, expired claims, repeated denials or old pending lines. Inspect `ai_requests` before changing limits. Preserve at least 24 hours of accounting plus every active cooldown, retain completion positions with ball history and budget storage for both tables. Automatic pruning is absent. A quota denial leaves pending work untouched and moderation fails closed. HTTP 429 pauses the provider for at least a minute. [Groq response headers](https://console.groq.com/docs/rate-limits) can extend cooldowns. Auth failures stop all calls to that provider and permanent configuration errors stop that model. These stops persist as infinite cooldowns across restarts. After fixing the cause and obtaining authorization, have the database operator clear only the affected infinite cooldowns by reservation ID, keeping all accounting rows. Stop workers with SIGTERM and allow time for cancellation and a final database write. Recheck pending work after any ambiguous shutdown.

## Monitor and recover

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

Use a restricted directory outside the build context. Take a consistent logical dump at least daily and before each migration. The backup contains private account and chat records. In Bash, with a verified encryption recipient and recovery key held separately, use the following example. Verify each exit code and the encrypted copy before treating the backup as available.

```bash
set -eo pipefail
sudo -v
umask 077
install -d -m 700 "$HOME/.krikbuzz/backups"
archive="$HOME/.krikbuzz/backups/$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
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
