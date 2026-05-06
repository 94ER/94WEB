Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-local-tools.ps1')
. (Join-Path $PSScriptRoot 'load-env.ps1')

$root = Split-Path -Parent $PSScriptRoot
$configTemplate = Join-Path $root 'config\system.template.json'
$configPath = Join-Path $root 'config\system.json'
$memoryPath = Join-Path $root 'gitnexus\memory.json'
$skillsPath = Join-Path $root 'gitnexus\skill-templates.json'
$dashboardPath = Join-Path $root 'dashboard\status.json'

if (-not (Test-Path $configPath)) {
    Copy-Item $configTemplate $configPath -Force
}

if (-not (Test-Path $memoryPath)) {
    @'
{
  "projectMemory": [],
  "decisionHistory": [],
  "knowledgeGraph": [],
  "taskSummaries": []
}
'@ | Set-Content -Path $memoryPath -Encoding utf8
}

if (-not (Test-Path $skillsPath)) {
    @'
{
  "templates": []
}
'@ | Set-Content -Path $skillsPath -Encoding utf8
}

if (-not (Test-Path $dashboardPath)) {
    @'
{
  "system": "idle",
  "activeTasks": [],
  "lastHeartbeat": null
}
'@ | Set-Content -Path $dashboardPath -Encoding utf8
}

$dirs = @('runtime\state', 'runtime\events', 'runtime\checkpoints', 'tasks\archive', 'tasks\inbox', 'logs', 'repos')
foreach ($d in $dirs) {
    $path = Join-Path $root $d
    if (-not (Test-Path $path)) {
        New-Item -ItemType Directory -Path $path -Force | Out-Null
    }
}

Write-Host 'Bootstrap complete.'
Write-Host "Config: $configPath"
