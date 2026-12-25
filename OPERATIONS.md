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

The generator sets `KB_HOST`, `KB_RELEASE`, `KB_NAMESPACE`, `KB_POSTGRES_PASSWORD`, `KB_OWNER_PASSWORD`, `KB_DB_PASSWORD` and `KB_JWT_SECRET`. Redis is unauthenticated within the isolated storage network. Do not attach untrusted clients. The SPA uses same-origin `/api` and `/ws` without separate origin or endpoint variables. The two APIs share the signing key and issue 30-minute sessions. The release fixes `AI_ENABLED=false` and `CHAT_MODERATION_PROVIDER=off`. Leave provider credentials out of the release and generated settings. Future provider support requires separate validation and a private server-only secret source.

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
```

### Initialize or upgrade

Only after approval, start the private storage services. Verify the expected project and volumes before every write.

```bash
kb up -d --wait postgres redis
```

For upgrades, first review all schema changes, check available space, quiesce writes and make the backup below. Preserve the old release directory, image tags and configuration. Schedule downtime for incompatible changes. Stop Caddy before the APIs and stop the simulator before the publisher. Verify no other writer is active. Avoid automatic migration on a container restart.

```bash
kb run --rm -T migrate
kb run --rm -T tools
kb up -d --no-build --wait --wait-timeout 90 api-a api-b simulator publisher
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

Apply migration 0006. The worker stays off by default. For separately approved continuous local use set `SUMMARY_PROVIDER=groq`, `SUMMARY_OPT_IN=yes`, a server-only key and `SUMMARY_MODEL=openai/gpt-oss-20b` or `openai/gpt-oss-120b`. Keep the common AI flag off. Run `npm.cmd run summaries`. This processes real local jobs. Use the [synthetic smoke checks](TESTING.md#ai-evaluation) for evaluation.

Selection covers the latest eight completions within one hour and expired processing leases. A separately authorized `npm.cmd run summaries -- --seq 123` considers only final sequence 123 once. Check the ledger first. Monitor status, attempts and available time in `innings_summaries`. Alert on old pending jobs, expired claims and failures. Older pending jobs require separate review. Terminal states cannot be reclaimed.

The worker polls every five seconds with one database connection and a 30-second lease. The provider timeout defaults to ten seconds and cannot exceed 20. Transient failures wait at least ten then 40 seconds with jitter and respect longer cooldowns. Three attempts including lost calls exhaust a job. Permanent errors fail immediately. Budget denial defers a job for one minute without spending an attempt. Absolute defaults are one slot, one request and 4,000 tokens per minute, three requests and 12,000 tokens per day. Other feature shares remain unchanged. Every call must still fit both provider and model ceilings.

## AI activation prerequisites

Production requires moderation off and explicitly rejects production Ask and summary selection. Rollout needs reviewed enablement changes on both APIs and the recap worker. Add separate supervised commentary and recap processes with restart and shutdown checks. Supply server-only keys, common limits, model selections and restricted outbound HTTPS to the approved provider for each caller. Keep storage internal. Test access, shared reservations, quality, provider capacity, stop controls, spend alerts and deployed live delivery before activation.

Ask allows five attempts per shared IP per minute but only one inference per minute and ten per day at 10%. Moderation allows three calls per minute and 30 daily before token limits, below even one user's five messages per ten seconds. Commentary allows six calls per minute and 60 daily against 24 per minute and 34,560 daily. Summaries need roughly 290 daily. Conservative reservations can constrain these further.

## Commentary worker

The default stack stays keyless with inference off. Apply migrations through 0006 before starting upgraded hubs. Migration 0005 adds reservation and completion-order tables, with no rewrite or automatic processing of existing balls. Use the same PostgreSQL database for both APIs and all workers. A database restore can lose recent usage evidence. Reconcile provider usage and cooldowns before resuming inference.

Automatic commentary claims consider the latest 24 deliveries within 120 seconds. At normal cadence the sequence window spans about one minute. Longer outages can leave pending rows stranded indefinitely. A missing or failed line is incomplete. A proposed recovery lane would snapshot bounded pending IDs, prioritize live reservations, cap historical calls and tokens per day, stop on lag or cooldown and reuse fenced claims. Reconcile unknown usage first. This lane is unimplemented. Exhausted attempts require reviewed repair.

For a separately approved deployment use the matching server image and `node server/dist/commentate.js` as a dedicated process. It needs the runtime storage environment, the same Redis namespace, a private server-only key and outbound HTTPS to the approved endpoint. The current internal storage network alone provides no public egress. Authorize and configure an egress path separately. No inbound port, JWT key, migration role or browser credentials are required. Budget up to four additional PostgreSQL connections per worker. Keep the API, simulator and publisher settings unchanged. No worker starts with the production Compose definition.

Use `npm.cmd run commentary -- --status` locally or `node server/dist/commentate.js --status` inside the server image for counts and oldest unresolved timestamps. The status command makes zero inference requests. Check historical counts, daily spend and measured model latency before authorizing any batch. For later authorized continuous use only, set `AI_ENABLED=true`, `COMMENTARY_OPT_IN=yes`, `COMMENTARY_PROVIDER=groq`, `COMMENTARY_MODEL` and `GROQ_API_KEY` in the worker process alone. Keep the common environment AI-disabled. Start locally with `npm.cmd run commentary`. An authorized `npm.cmd run commentary -- --seq 123` attempts only that pending sequence once, subject to the same quota, retry time and attempt ceiling. Stop the continuous worker during targeted backfill. No command resets exhausted attempts.

The default worker has one lane (maximum eight), an 8,000 ms deadline (maximum 20,000) and 256 completion tokens (maximum 1,024). See [.env.example](.env.example) for settings. Configure identical shared limits everywhere. The `AI_RPM`, `AI_RPD`, `AI_TPM`, `AI_TPD` and `AI_CONCURRENCY` defaults are 10, 100, 8,000, 200,000 and 3. Per-model names use the same suffix with the model uppercased and punctuation replaced by underscores, e.g. `AI_OPENAI_GPT_OSS_120B_RPM`. The same defaults apply independently as ceilings. Commentary gets 60 percent, moderation 30 percent. At these settings even the theoretical 60 commentary calls per day cover only a fraction of continuous play.

Inspect structured inference records for model, feature, latency, reservation, known token counts and outcome. Alert on failures, growing unresolved counts, expired claims, repeated denials or old pending lines. Inspect `ai_requests` before changing limits. Preserve at least 24 hours of accounting plus every active cooldown, retain completion positions with ball history and budget storage for both tables. Automatic pruning is absent. A quota denial leaves pending work untouched and moderation fails closed. HTTP 429 pauses the provider for at least a minute. [Groq response headers](https://console.groq.com/docs/rate-limits) can extend cooldowns. Auth failures stop all calls to that provider and permanent configuration errors stop that model. These stops persist as infinite cooldowns across restarts. After fixing the cause and obtaining authorization, have the database operator clear only the affected infinite cooldowns by reservation ID, keeping all accounting rows. Stop workers with SIGTERM and allow time for cancellation and a final database write. Recheck pending work after any ambiguous shutdown.

## Monitor and recover

- Check `kb ps`, `kb stats --no-stream`, `df -h` and `sudo docker system df`. Keep space for database growth, WAL, Redis append-only rewrites, a restore, old release images and logs. Monitor both free bytes and inodes. At 2.5 seconds per ball the history grows by about 34,560 deliveries daily. Measure actual database size with `SELECT pg_size_pretty(pg_database_size(current_database()));` and forecast from the daily change.
- Review recent logs privately with `kb logs --since 10m --tail 100 simulator publisher api-a api-b caddy`. The local log driver rotates three 10 MB files per service. Look for delayed ticks, retry counts, pool timeouts, disconnected subscriptions, slow readers and publication lag. HTTP health measures only the responding process. Readiness includes PostgreSQL and Redis. A 503 during Redis loss is intentional.
- Check the committed cursor and age every few seconds. Alert on gaps over three seconds and a growing publication backlog. Review pending commentary before enabling any inference. Run the query below with `kb exec -T postgres psql -X -U postgres -d krikbuzz`. The worker health checks watch progress in tmpfs and can lag a short stall. Health status alone does not restart a hung process or page an operator.
- For a stall, inspect the simulator status, PostgreSQL locks, logs, disk, CPU and checkpoint errors. Resolve the cause before `kb restart simulator`. Never adjust the sequence, clear the scorecard or start an extra writer. For backlog, inspect Redis availability and the publisher first. Restore the service, watch the backlog drain and leave publication markers intact. A failed hub can be restarted separately. Expect clients to reconnect from their last applied sequence.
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
