Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-local-tools.ps1')
. (Join-Path $PSScriptRoot 'load-env.ps1')

$root = Split-Path -Parent $PSScriptRoot
Write-Host 'Start Hermes in one terminal and start the chat gateway in another terminal.'
Write-Host 'Terminal 1: .\\scripts\\run-hermes.ps1'
Write-Host 'Terminal 2: .\\scripts\\start-chat-gateway.ps1'
Write-Host 'Use .\\scripts\\heartbeat.ps1 for an immediate status snapshot.'
