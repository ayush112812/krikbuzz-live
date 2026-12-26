import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'

const project = 'kbtest' + randomUUID().replaceAll('-', '')
// Never let a developer's shell settings substitute production data, keys or
// credentials for the generated test settings (including Docker contexts).
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^(KB_|COMPOSE_|ACCOUNT_|DOCKER_HOST|DOCKER_CONTEXT)/i.test(key),
  ),
)

function docker(args, options = {}) {
  try {
    return execFileSync('docker', args, {
      windowsHide: true,
      stdio: 'pipe',
      timeout: 600000,
      ...options,
      env: { ...env, ...options.env },
    })
  } catch (e) {
    // Never log full commands, environment, Compose output or database rows.
    throw new Error('Docker ' + args[0] + ' failed (exit ' + e.status + ')')
  }
}

export function rehearsal(mock = false) {
  const endpoint = docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'])
    .toString()
    .trim()
  assert(/^(npipe|unix):/.test(endpoint), 'Local Docker Engine required')
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync('.tmp/stack-')
  const file = join(dir, '.env.test')
  execFileSync(process.execPath, ['ops/configure.mjs', file, 'localhost', project], { env })
  const limits = join(dir, 'limits')
  const dummy = join(dir, 'placeholder')
  if (mock) {
    copyFileSync('ops/ai-limits.example', limits)
    writeFileSync(dummy, 'test-only-' + randomUUID(), { flag: 'wx' })
    appendFileSync(
      file,
      [
        'KB_AI_APPROVAL=yes',
        'KB_GROQ_CENTS=40',
        'KB_CF_CENTS=30',
        readFileSync('ops/ai-profile.example', 'utf8').trim(),
        'KB_CF_ACCOUNT=' + 'a'.repeat(32),
        'KB_GROQ_FILE=' + dummy.replaceAll('\\', '/'),
        'KB_COMMENTARY_FILE=' + dummy.replaceAll('\\', '/'),
        'KB_LIMITS_FILE=' + limits.replaceAll('\\', '/'),
        '',
      ].join('\n'),
    )
  }
  const projects = new Set()
  function stack(name) {
    assert(!docker(['volume', 'ls', '-q', '--filter', 'name=' + name + '_']).length)
    assert(!docker(['ps', '-aq', '--filter', 'label=com.docker.compose.project=' + name]).length)
    const args = [
      'compose',
      '--env-file',
      file,
      '-p',
      name,
      '-f',
      'compose.production.yaml',
      '-f',
      'compose.rehearsal.yaml',
      ...(mock
        ? [
            '-f',
            'compose.ai.yaml',
            '-f',
            'compose.mock.yaml',
            '--profile',
            'commentary',
            '--profile',
            'summary',
          ]
        : []),
    ]
    const run = (command, options) => {
      try {
        return docker([...args, ...command], options)
      } catch (cause) {
        if (command[0] === 'up') {
          // Keep the failed service and health evidence before releasing the test stack.
          // Arguments, logs and inspection of container environments can reveal credentials.
          const status = docker([
            'ps',
            '-a',
            '--filter',
            'label=com.docker.compose.project=' + name,
            '--format',
            '{{.Names}} {{.Status}}',
          ])
          console.error(status.toString())
        }
        throw new Error('Compose failed during ' + command[0] + ' for ' + name, { cause })
      }
    }
    // Check the effective ports privately. No public services or certificates.
    const config = JSON.parse(run(['config', '--format', 'json']))
    // Resolve the public definition without starting it or requesting a certificate.
    const release = JSON.parse(
      docker([
        'compose',
        '--env-file',
        file,
        '-p',
        name,
        '-f',
        'compose.production.yaml',
        '-f',
        'compose.public.yaml',
        'config',
        '--format',
        'json',
      ]),
    )
    const edge = release.services.caddy
    assert.equal(edge.environment.SITE_HOST, 'localhost')
    assert.deepEqual(
      edge.ports.map((p) => Number(p.published)).sort((a, b) => a - b),
      [80, 443],
    )
    assert(edge.volumes.some((v) => v.type === 'volume' && v.target === '/data'))
    for (const [role, service] of Object.entries(release.services)) {
      if (role !== 'caddy') assert(!service.ports)
    }
    assert.equal(config.networks.backend.ipam.config[0].ip_range, '172.30.239.8/29')
    assert.equal(config.services.caddy.networks.backend.ipv4_address, '172.30.239.2')
    for (const [service, entry] of Object.entries(config.services)) {
      if (service === 'caddy') {
        assert.equal(entry.environment.SITE_HOST, 'localhost')
        assert.equal(entry.ports.length, 2)
        assert(entry.ports.every((p) => p.host_ip === '127.0.0.1'))
      } else assert(!entry.ports)
    }
    if (mock) {
      for (const net of ['ai_transport', 'storage', 'backend'])
        assert(config.networks[net].internal)
      for (const name of ['api-a', 'api-b', 'commentary', 'summary']) {
        const service = config.services[name]
        assert('ai_transport' in service.networks && !('edge' in service.networks))
        assert.equal(service.secrets.length, 1)
        assert(!service.environment.GROQ_API_KEY && !service.environment.CLOUDFLARE_API_TOKEN)
      }
      for (const name of ['postgres', 'redis', 'simulator', 'simulator-standby', 'publisher']) {
        assert.deepEqual(Object.keys(config.services[name].networks), ['storage'])
        assert(!config.services[name].secrets)
      }
    }
    projects.add(run)
    return {
      run,
      compose: (...command) => run(command).toString().trim(),
      sql: (query) =>
        run(
          [
            'exec',
            '-T',
            'postgres',
            'psql',
            '-XAt',
            '-v',
            'ON_ERROR_STOP=1',
            '-U',
            'postgres',
            '-d',
            'krikbuzz',
          ],
          { input: query },
        )
          .toString()
          .trim(),
      init() {
        this.compose('up', '-d', '--wait', 'postgres')
      },
      prepare() {
        this.compose('run', '--rm', '--no-deps', '-T', 'migrate')
        return this.compose('run', '--rm', '--no-deps', '-T', 'tools')
      },
      stats() {
        const names = this.compose('ps', '-q').split(/\s+/)
        console.log(
          docker([
            'stats',
            '--no-stream',
            '--format',
            '{{.Name}} {{.CPUPerc}} {{.MemUsage}}',
            ...names,
          ]).toString(),
        )
      },
      async probe(ca, mode) {
        // The probe contains no credentials and has access only to Caddy.
        const child = spawn('docker', [...args, 'run', '--rm', '-T', '--no-deps', 'probe', mode], {
          env,
          windowsHide: true,
          timeout: 240000,
          stdio: ['pipe', 'inherit', 'inherit'],
        })
        child.stdin.end(ca)
        // Read the real socket counts on each API during the stable window.
        let split
        const sample =
          mode === 'fanout' &&
          setTimeout(() => {
            try {
              const counts = ['api-a', 'api-b'].map((hub) => {
                const lines = this.compose('logs', '--no-log-prefix', hub).split('\n')
                const status = lines
                  .filter((l) => l.includes('"Hub status"'))
                  .map((l) => JSON.parse(l))
                  .at(-1)
                assert.equal(status.instance, hub)
                return status.active
              })
              split = counts
              console.log('Active WSS clients on api-a and api-b', split)
            } catch {
              console.error('Missing hub sample')
            }
          }, 60000)
        try {
          const [code] = await once(child, 'close')
          if (sample) {
            // Keep the Docker-wide resource probe out of the timed delivery window.
            this.stats()
            const logs = this.compose('logs', '--no-log-prefix', 'simulator', 'simulator-standby')
            for (const line of logs.split('\n')) {
              if (!line.startsWith('{"simulator":"delayed"')) continue
              const row = JSON.parse(line)
              console.log('Delayed simulator sample', {
                seq: row.latestSeq,
                late: row.delayMs,
                loop: row.loopMaxMs,
                timer: row.timerLateMs,
                checkout: row.acquireMs,
                lockRead: row.lockMs,
                transaction: row.transactionMs,
                commit: row.commitMs,
              })
            }
          }
          assert.equal(code, 0, 'Proxy probe failed')
          if (sample) assert(split && split.every((n) => n > 0) && split[0] + split[1] === 50)
        } finally {
          if (sample) clearTimeout(sample)
        }
      },
    }
  }
  return {
    main: stack(project),
    restore: () => stack(project + 'restore'),
    close() {
      // Only fresh UUID projects checked above can enter this set.
      for (const run of projects) run(['down', '--volumes', '--timeout', '20'])
      if (mock) {
        unlinkSync(dummy)
        unlinkSync(limits)
      }
      unlinkSync(file)
      rmdirSync(dir)
    },
  }
}
