# Single-host operations

The production stack targets Ubuntu 24.04 LTS with Docker Engine, the Compose v2 plugin and a direct DNS record. Two hubs share one machine. Losing that host stops every service. There is no deployed endpoint or measured host capacity yet.

## Rehearse on a development machine

With Node 24, npm 11, local Linux containers and Chromium installed, use PowerShell from the repository root.

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run test:production
```

For installed Edge, set `$env:PLAYWRIGHT_CHANNEL = 'msedge'` instead of installing Chromium. Keep other benchmarks idle. Reserve loopback ports 18080 and 18443 and the unused Docker subnet 172.30.239.0/28. The runner builds both images, generates random credentials, creates fresh projects, exercises outages and restores a dump in memory. It removes only its own test projects and volumes on exit. A hard interruption may leave `kbtest…` resources. Identify their Compose labels and volumes before any cleanup.

Only the rehearsal overlay publishes these two loopback ports. Caddy uses its internal CA for localhost. The Node clients trust that particular CA and check the name. A temporary browser pins the verified leaf public key. No system trust store changes. See [test scope and measurements](TESTING.md).

## Plan the host

Before provisioning, confirm the target, region, owner, existing data, approval for charges, DNS control, administrative access, backup destination and recovery point. Check the SSH host fingerprint independently. Keep the private key locally. Check that the bridge range does not overlap a private network or VPN. Changing that range also requires changing the exact Caddy peer in the API validator, Compose and tests.

For an authorized Lightsail installation, the following steps use a single public IPv4 address.

1. Check **Instances**, **Networking**, **Storage** and **Domains & DNS** in the [Lightsail console](https://lightsail.aws.amazon.com/). Verify ownership and use of any existing resources. Record the old DNS value and TTL. Check for conflicting A, AAAA or CNAME records at the authoritative DNS provider.
2. For a new host, choose **Create instance**, **Asia Pacific (Mumbai)**, **Linux/Unix**, **OS Only**, **Ubuntu 24.04 LTS**. Select an SSH key whose private half you control. Confirm the IPv4 bundle, disk and transfer allowance before choosing **Create instance**. The initial sizing candidate is 8 GB RAM, 2 vCPUs and 160 GB SSD. Check current [pricing and regional allowances](https://aws.amazon.com/lightsail/pricing/).
3. Under the instance's **Networking** tab, restrict SSH TCP 22 to the administrator's source IP. Allow only TCP 80 and 443 for application traffic at cutover. Review IPv6 separately if enabled. Under **Networking → Create static IP**, select Mumbai and the instance, name the address and attach it. See [static IP instructions](https://docs.aws.amazon.com/lightsail/latest/userguide/lightsail-create-static-ip.html).
4. For off-host copies, choose **Storage → Create bucket**, Mumbai, an approved plan and a unique name. Keep [bucket permissions](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-faq-buckets.html) private. Confirm encryption, retention, independent recovery access and a tested transfer method before relying on it.
5. At cutover, create an **A** record for the approved subdomain pointing directly to the attached IPv4. In an existing Lightsail zone use **Domains & DNS → zone → DNS records → Add record**. Otherwise use the current authoritative provider. Leave unrelated records and nameservers unchanged. Avoid another proxy in front of Caddy. Confirm DNS resolution and reachability before starting public TLS.

## Prepare a release

Use the [Docker Engine instructions for Ubuntu](https://docs.docker.com/engine/install/ubuntu/), including Buildx and the Compose plugin. Check `docker version`, `docker compose version`, `systemctl is-enabled docker`, clock synchronization and free disk. Restrict Docker access like root access. Check published ports explicitly because Docker port publishing can bypass host firewall rules.

Export only a reviewed, verified Git revision on the development machine. For example, after checking `git status -sb`, `git rev-parse HEAD` and the tracked names, use `git archive --format=tar -o ../release.tar HEAD`. Verify a SHA-256 checksum at both ends. Transfer only this archive over approved SSH and extract into a new empty release directory. No repository login, working directory, `.env`, backup or cloud key belongs in it.

Keep a private configuration directory outside all releases. From the release directory, on first installation only, generate a new file with Node 24. Set `SITE` to the bare public hostname and `REV` to the verified revision first. Use a separate, restricted shell without inherited `KB_*` overrides. The example uses the same Node image as the application build.

```bash
umask 077
install -d -m 700 "$HOME/.krikbuzz"
export SETTINGS="$HOME/.krikbuzz/.env.production"
docker run --rm --network none --user "$(id -u):$(id -g)" \
  -v "$PWD/ops/configure.mjs:/configure.mjs:ro" -v "$HOME/.krikbuzz:/private" \
  node:24.24.0-bookworm-slim node /configure.mjs /private/.env.production "${SITE:?}" "${REV:?}"
```

The generator refuses to overwrite a file. It generates independent 32-byte hexadecimal secrets for bootstrap, migrations, runtime and signing, plus a shared namespace. Back up this file separately under encryption. For later releases retain the file and change only `KB_RELEASE` to the new verified tag. PostgreSQL initializes roles only on an empty volume. Replacing a password in Compose alone cannot rotate an existing database role. Changing the signing key invalidates sessions and changes rate-limit keys.

## Start or upgrade

Run the following Bash function in the new tracked release directory. Use a stable project name across upgrades. Keep `SETTINGS` pointing at the private file. Never print resolved Compose configuration, container environments, user data or request headers.

```bash
kb() {
  docker compose --env-file "${SETTINGS:?}" -p krikbuzzprod \
    -f compose.production.yaml -f compose.public.yaml "$@"
}
kb --profile tools config --quiet
kb build api-a caddy
kb up -d --wait postgres redis
```

For upgrades, first review all schema changes, check available space, quiesce writes and make the backup below. Preserve the old release directory, image tags and configuration. Schedule downtime for incompatible changes. Stop Caddy before the APIs and stop the simulator before the publisher. Verify no other writer is active. Avoid automatic migration on a container restart.

```bash
kb run --rm -T migrate
kb run --rm -T tools
kb up -d --no-build --wait --wait-timeout 90
kb ps
kb exec -T simulator node server/dist/simulate.js --status
```

Stop at any failed command. The tool services exit after migration or idempotent seed. Caddy uses persistent data for ACME account and certificate state. Serve ports 80 and 443 only after DNS, public certificate issuance and traffic are approved. The first validation should include the exact health response, readiness, two advancing snapshots, an incognito scorecard and a WSS reconnect. Confirm both hub names in `X-Krikbuzz-Hub`. Performance on a public link needs a separately approved measurement.

For a controlled account, supply `ACCOUNT_EMAIL`, `ACCOUNT_NAME` and `ACCOUNT_PASSWORD` from a private, temporary environment. Use `kb run --rm -T -e ACCOUNT_EMAIL -e ACCOUNT_NAME -e ACCOUNT_PASSWORD tools node server/dist/account.js fan` and unset the values immediately. Substitute `admin` only for an authorized operator. Do not share admin credentials with guests.

## Monitor and recover

- Check `kb ps`, `kb stats --no-stream`, `df -h` and `docker system df`. Keep space for database growth, WAL, Redis append-only rewrites, a restore, old release images and logs. Monitor both free bytes and inodes. At 2.5 seconds per ball the history grows by about 34,560 deliveries daily. Measure actual database size with `SELECT pg_size_pretty(pg_database_size(current_database()));` and forecast from the daily change.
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
umask 077
install -d -m 700 "$HOME/.krikbuzz/backups"
archive="$HOME/.krikbuzz/backups/$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
kb exec -T postgres pg_dump -U postgres -Fc --no-owner --no-acl krikbuzz |
  gpg --encrypt --recipient "${BACKUP_RECIPIENT:?}" --output "$archive"
sha256sum "$archive" > "$archive.sha256"
```

Copy the encrypted file and checksum to the approved private off-host destination. Verify the checksum after download. Keep multiple generations with a tested retention limit. Record the revision, schema version, backup time and last observed sequence. Daily dumps alone can lose up to a day of writes. Tighter objectives require more frequent backups or WAL archiving. No scheduled transfer or alert service is included.

Restore first to a **fresh project** with a distinct project name and new volumes. Use the matching release and an isolated PostgreSQL instance of a compatible major version. The example starts only PostgreSQL and the simulator on the storage network. Use a separate host or stop the original stack with `kb down` in a maintenance window if Docker reports a subnet conflict. Preserve all volumes.

```bash
restore_stack() {
  docker compose --env-file "${SETTINGS:?}" -p "${FRESH_PROJECT:?}" -f compose.production.yaml "$@"
}
restore_stack up -d --wait postgres
sha256sum --check "$archive.sha256"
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
