#requires -Version 7.0
# Windows regression, including the full local mock run. Never opt in to a provider.
$ErrorActionPreference = 'Stop'
$original = [Console]::OutputEncoding
try {
    [Console]::OutputEncoding = [Text.Encoding]::GetEncoding(437)
    $report = & (Join-Path $PSScriptRoot '../../ops/granite-endurance.ps1') | ConvertFrom-Json
    if ([Console]::OutputEncoding.CodePage -ne 437) { throw 'Console encoding was not restored' }
    if (!$report.verified -or $report.realAttempts -ne 0 -or $report.mockHits -ne 120) {
        throw 'Expected a completed mock evaluation'
    }
    $expected = "One more for Rao $([char]0x2014) Das takes strike."
    if ($report.examples[0].commentary -cne $expected) { throw 'Corrupted UTF-8 report text' }
    'Mock commentary and original console encoding verified'
} finally {
    [Console]::OutputEncoding = $original
}
