Set-StrictMode -Version Latest

function Get-GitNexusMemory {
    param([string]$RootPath)
    $path = Join-Path $RootPath 'gitnexus\memory.json'
    Get-Content $path -Raw | ConvertFrom-Json
}

function Save-GitNexusMemory {
    param(
        [string]$RootPath,
        $Memory
    )
    $path = Join-Path $RootPath 'gitnexus\memory.json'
    $Memory | ConvertTo-Json -Depth 10 | Set-Content -Path $path -Encoding utf8
}

function Add-GitNexusTaskSummary {
    param(
        [string]$RootPath,
        [hashtable]$Summary
    )
    $memory = Get-GitNexusMemory -RootPath $RootPath
    $memory.taskSummaries += [pscustomobject]$Summary
    Save-GitNexusMemory -RootPath $RootPath -Memory $memory
}

function Add-GitNexusSkillTemplate {
    param(
        [string]$RootPath,
        [hashtable]$Template
    )
    $path = Join-Path $RootPath 'gitnexus\skill-templates.json'
    $data = Get-Content $path -Raw | ConvertFrom-Json
    $data.templates += [pscustomobject]$Template
    $data | ConvertTo-Json -Depth 10 | Set-Content -Path $path -Encoding utf8
}

Export-ModuleMember -Function Get-GitNexusMemory, Save-GitNexusMemory, Add-GitNexusTaskSummary, Add-GitNexusSkillTemplate
