param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ArgsList
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-local-tools.ps1')
. (Join-Path $PSScriptRoot 'use-utf8.ps1')

$root = Split-Path -Parent $PSScriptRoot
$nodeExe = Join-Path $root 'tools\nodejs\node.exe'

Push-Location $root
try {
    if (Test-Path $nodeExe) {
        & $nodeExe src\agency-cli.js @ArgsList
    } else {
        & node src\agency-cli.js @ArgsList
    }
} finally {
    Pop-Location
}
