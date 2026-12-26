#requires -Version 7.0
[CmdletBinding()]
param([switch]$ApproveGranite120)

$ErrorActionPreference = 'Stop'
$started = @()
$previousMode = $env:NODE_ENV
$previousDisableEnv = $env:COMPOSE_DISABLE_ENV_FILE
$token = $null
$account = $null
$payload = $null
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    if ($env:CI -or $env:NODE_ENV -eq 'production' -or $env:NODE_OPTIONS -or
        $env:GROQ_API_KEY -or $env:CLOUDFLARE_API_TOKEN -or $env:DOCKER_HOST -or
        $env:COMPOSE_FILE -or $env:COMPOSE_ENV_FILES -or $env:COMPOSE_PROJECT_NAME -or $env:GRANITE_FIXTURE) {
        throw 'Use a fresh local development shell without credentials or overrides.'
    }
    foreach ($tool in 'node', 'npm.cmd', 'docker') {
        $null = Get-Command -Name $tool -CommandType Application
    }
    if ((node -p "process.versions.node.split('.')[0]") -ne '24') { throw 'Use Node 24.' }
    if (!(Test-Path -LiteralPath 'node_modules/tsx') -or !(Test-Path -LiteralPath 'tests/ai/granite-run.ts')) {
        throw 'Install the locked workspaces first with npm.cmd ci.'
    }
    $engine = docker context inspect --format '{{.Endpoints.docker.Host}}'
    if ($LASTEXITCODE -or $engine -notmatch '^npipe:') { throw 'Local Docker Desktop required.' }
    docker compose version | Out-Null
    if ($LASTEXITCODE) { throw 'Docker Compose required.' }
    $env:NODE_ENV = 'development'
    npm.cmd run build:shared | Out-Null
    if ($LASTEXITCODE) { throw 'Shared build failed.' }
    # Bypass any development .env overrides, including other Docker targets.
    $env:COMPOSE_DISABLE_ENV_FILE = '1'
    $compose = @('compose', '-p', 'krikbuzz-live', '-f', 'compose.yaml', '--profile', 'test')
    $running = @(docker @compose ps --status running --services)
    if ($LASTEXITCODE) { throw 'Cannot inspect test services.' }
    foreach ($service in 'postgres-test', 'redis-test') {
        if ($service -in $running) { continue }
        $started += $service
        docker @compose up -d --no-recreate --no-deps --wait --wait-timeout 90 $service
        if ($LASTEXITCODE) { throw 'Cannot start test dependencies.' }
    }
    # The driver verifies the test role and applies every migration in a new schema.
    $entry = @('--import', 'tsx', 'tests/ai/granite-run.ts')
    if ($ApproveGranite120) {
        $account = (Read-Host 'Cloudflare account ID').Trim()
        if ($account -cnotmatch '^[0-9a-f]{32}$') { throw 'Invalid account ID.' }
        $token = Read-Host 'Workers AI token' -AsSecureString
        $payload = @{account=$account;token=[Net.NetworkCredential]::new('', $token).Password} | ConvertTo-Json -Compress
    }
    # PowerShell decodes native stdout before ConvertFrom-Json. Node writes UTF-8
    # even when the inherited Windows console code page is OEM.
    $previousEncoding = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
        if ($ApproveGranite120) {
            # No credentials on the command line, in environment variables, in files or in workers.
            $result = $payload | node @entry --owner-granite-120 2>$null
        } else {
            $result = node @entry --mock 2>$null
        }
        $code = $LASTEXITCODE
    } finally {
        [Console]::OutputEncoding = $previousEncoding
    }
    $report = @($result | Where-Object { $_.StartsWith('GraniteReport ') })
    if ($report.Count -ne 1) { throw 'No completed report. Check the local fixtures and usage before retrying.' }
    $report[0].Substring(14) | ConvertFrom-Json | ConvertTo-Json -Depth 10
    if ($code) { throw 'Verification incomplete. Inspect the report before any further run.' }
} finally {
    $payload = $null
    $account = $null
    if ($token) { $token.Dispose() }
    $token = $null
    $env:NODE_ENV = $previousMode
    try {
        foreach ($service in $started) {
            docker @compose stop $service
            if ($LASTEXITCODE) { Write-Warning "Check the test service $service." }
        }
    } finally {
        $env:COMPOSE_DISABLE_ENV_FILE = $previousDisableEnv
        Pop-Location
    }
}
