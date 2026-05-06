param(
    [int]$LoopSeconds = 30
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-local-tools.ps1')
. (Join-Path $PSScriptRoot 'load-env.ps1')

Import-Module (Join-Path (Split-Path -Parent $PSScriptRoot) 'hermes\hermes.psm1') -Force

$root = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $root 'config\system.json'
if (-not (Test-Path $configPath)) {
    throw 'Run scripts/bootstrap.ps1 first.'
}

Write-Host 'Hermes polling started. Press Ctrl+C to stop.'
while ($true) {
    Invoke-HermesHeartbeat -RootPath $root | Out-Null
    $inbox = Join-Path $root 'tasks\inbox'
    $taskFiles = Get-ChildItem -Path $inbox -Filter '*.json' -ErrorAction SilentlyContinue
    foreach ($taskFile in $taskFiles) {
        $task = Get-Content $taskFile.FullName -Raw | ConvertFrom-Json
        Start-HermesTask -RootPath $root -UserInput $task.userInput -TaskId $task.taskId | Out-Null
        Move-Item $taskFile.FullName (Join-Path $root ("tasks\archive\{0}.json" -f $task.taskId)) -Force
    }
    Start-Sleep -Seconds $LoopSeconds
}
