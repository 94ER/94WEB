param(
    [Parameter(Mandatory = $true)]
    [string]$TaskId,
    [string]$Action = 'auto'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-utf8.ps1')
. (Join-Path $PSScriptRoot 'use-local-tools.ps1')
. (Join-Path $PSScriptRoot 'load-env.ps1')

Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'hermes\hermes.psm1') -Force
$root = Split-Path -Parent $PSScriptRoot
$result = Confirm-HermesTask -RootPath $root -TaskId $TaskId -Action $Action
$result | ConvertTo-Json -Depth 8
