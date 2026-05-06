param(
    [string]$EnvFile = (Join-Path (Split-Path -Parent $PSScriptRoot) 'config\.env')
)

if (-not (Test-Path $EnvFile)) {
    return
}

Get-Content $EnvFile | ForEach-Object {
    if (-not $_) { return }
    if ($_.Trim().StartsWith('#')) { return }
    $parts = $_ -split '=', 2
    if ($parts.Count -eq 2) {
        [Environment]::SetEnvironmentVariable($parts[0].Trim(), $parts[1].Trim(), 'Process')
    }
}
