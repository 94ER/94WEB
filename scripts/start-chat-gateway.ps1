Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-local-tools.ps1')
. (Join-Path $PSScriptRoot 'load-env.ps1')

$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    & node src\chat-gateway.js
} finally {
    Pop-Location
}
