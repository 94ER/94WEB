Set-StrictMode -Version Latest

Import-Module (Join-Path $PSScriptRoot '..\brain\brain.psm1') -Force
Import-Module (Join-Path $PSScriptRoot '..\gitnexus\gitnexus.psm1') -Force
Import-Module (Join-Path $PSScriptRoot '..\recursive_mas\recursive-mas.psm1') -Force
Import-Module (Join-Path $PSScriptRoot '..\trae_mcp_gateway\trae-mcp-gateway.psm1') -Force

function Get-HermesConfig {
    param([string]$RootPath)
    Get-Content (Join-Path $RootPath 'config\system.json') -Raw | ConvertFrom-Json
}

function Get-HermesState {
    param(
        [string]$RootPath,
        [string]$TaskId
    )
    $statePath = Join-Path $RootPath ("runtime\state\{0}.json" -f $TaskId)
    if (-not (Test-Path $statePath)) {
        throw "Task state not found: $TaskId"
    }
    Get-Content $statePath -Raw | ConvertFrom-Json
}

function New-HermesTaskId {
    Get-Date -Format 'yyyyMMdd-HHmmssfff'
}

function Write-HermesEvent {
    param(
        [string]$RootPath,
        [string]$TaskId,
        [string]$Stage,
        [string]$Message,
        $Data
    )
    $eventDir = Join-Path $RootPath ("runtime\events\$TaskId")
    if (-not (Test-Path $eventDir)) {
        New-Item -ItemType Directory -Path $eventDir -Force | Out-Null
    }
    $timestamp = Get-Date -Format 'yyyy-MM-ddTHH:mm:ssK'
    $payload = [ordered]@{
        timestamp = $timestamp
        taskId = $TaskId
        stage = $Stage
        message = $Message
        data = $Data
    }
    $fileName = Join-Path $eventDir ((Get-Date -Format 'yyyyMMddHHmmssfff') + '.json')
    $payload | ConvertTo-Json -Depth 10 | Set-Content -Path $fileName -Encoding utf8
    Add-Content -Path (Join-Path $RootPath 'AI_CONVERSATION_LOG.md') -Value ("- [$timestamp] [$TaskId] [$Stage] $Message")
}

function Save-HermesState {
    param(
        [string]$RootPath,
        $State
    )
    $statePath = Join-Path $RootPath ("runtime\state\{0}.json" -f $State.taskId)
    $State | ConvertTo-Json -Depth 10 | Set-Content -Path $statePath -Encoding utf8
}

function Set-HermesStatus {
    param(
        [string]$RootPath,
        $State,
        [string]$Status,
        [string]$Message
    )
    $State.status = $Status
    $State.updatedAt = Get-Date -Format o
    Save-HermesState -RootPath $RootPath -State $State
    Write-HermesEvent -RootPath $RootPath -TaskId $State.taskId -Stage $Status -Message $Message -Data $State
}

function Request-SafetyConfirmation {
    param(
        [string]$RootPath,
        $State,
        [string]$ActionName
    )
    $State.pendingConfirmation = $ActionName
    Set-HermesStatus -RootPath $RootPath -State $State -Status 'awaiting_user_confirmation' -Message ("waiting for user confirmation: {0}" -f $ActionName)
    return $false
}

function Complete-LearningLoop {
    param(
        [string]$RootPath,
        $State,
        $ReviewResult
    )
    $template = [ordered]@{
        title = "Task Template $($State.taskId)"
        summary = $ReviewResult.summary
        pattern = $State.plan.summary
        createdAt = Get-Date -Format o
    }
    Add-GitNexusSkillTemplate -RootPath $RootPath -Template $template
    Add-GitNexusTaskSummary -RootPath $RootPath -Summary ([ordered]@{
        taskId = $State.taskId
        input = $State.userInput
        provider = $State.brain.provider
        result = $ReviewResult.decision
        createdAt = Get-Date -Format o
    })
    Write-HermesEvent -RootPath $RootPath -TaskId $State.taskId -Stage 'learning' -Message 'learning loop completed and GitNexus updated' -Data @{ template = $template }
}

function Resolve-GitRemoteUrl {
    param(
        $Config
    )

    $owner = if ($env:GITHUB_OWNER) { $env:GITHUB_OWNER } else { $Config.github.repositoryOwner }
    $repo = if ($env:GITHUB_REPO) { $env:GITHUB_REPO } else { $Config.github.repositoryName }
    $token = $env:GITHUB_TOKEN

    if ($owner -and $repo -and $token) {
        return "https://x-access-token:$token@github.com/$owner/$repo.git"
    }

    if ($env:GITHUB_REMOTE_URL) {
        return $env:GITHUB_REMOTE_URL
    }

    if ($Config.github.repositoryUrl) {
        return $Config.github.repositoryUrl
    }

    return $null
}

function Ensure-ProjectGitRepository {
    param(
        [string]$RootPath,
        $Config
    )

    $insideWorkTree = $false
    try {
        $result = git rev-parse --is-inside-work-tree 2>$null
        if ($LASTEXITCODE -eq 0 -and $result -match 'true') {
            $insideWorkTree = $true
        }
    } catch {
        $insideWorkTree = $false
    }

    if (-not $insideWorkTree) {
        git init -b $Config.github.defaultBranch | Out-Null
    }

    $gitUserName = git config user.name 2>$null
    if (-not $gitUserName) {
        git config user.name 'Hermes Local Bot'
    }

    $gitUserEmail = git config user.email 2>$null
    if (-not $gitUserEmail) {
        git config user.email 'hermes@local.closed-loop'
    }
}

function Invoke-HermesGitPush {
    param(
        [string]$RootPath,
        $State,
        $Config
    )

    Ensure-ProjectGitRepository -RootPath $RootPath -Config $Config

    git checkout -B $State.branchName | Out-Null
    git add -A
    git commit --allow-empty -m "ai(task): $($State.taskId)" | Out-Null

    $remoteUrl = Resolve-GitRemoteUrl -Config $Config
    if (-not $remoteUrl) {
        return [pscustomobject][ordered]@{
            success = $false
            message = 'GitHub remote settings or token are missing.'
        }
    }

    $remoteName = 'origin'
    $remoteNames = @(git remote)
    if ($LASTEXITCODE -ne 0 -or ($remoteNames -notcontains $remoteName)) {
        git remote add $remoteName $remoteUrl
    } else {
        git remote set-url $remoteName $remoteUrl
    }

    git push -u $remoteName $State.branchName | Out-Null
    if ($LASTEXITCODE -ne 0) {
        return [pscustomobject][ordered]@{
            success = $false
            message = 'git push failed.'
        }
    }

    return [pscustomobject][ordered]@{
        success = $true
        message = 'git push completed'
    }
}

function Invoke-HermesMerge {
    param(
        [string]$RootPath,
        $State,
        $Config
    )

    Ensure-ProjectGitRepository -RootPath $RootPath -Config $Config
    $defaultBranch = $Config.github.defaultBranch
    $localBranchRefs = @(git branch --list $defaultBranch)
    $localBranchExists = $localBranchRefs.Count -gt 0

    if ($localBranchExists) {
        git checkout $defaultBranch | Out-Null
        git merge --no-ff $State.branchName -m "merge task $($State.taskId)" | Out-Null
    } else {
        git checkout -B $defaultBranch $State.branchName | Out-Null
    }

    $remoteUrl = Resolve-GitRemoteUrl -Config $Config
    if (-not $remoteUrl) {
        return [pscustomobject][ordered]@{
            success = $false
            message = 'GitHub remote settings or token are missing for main branch push.'
        }
    }

    git push -u origin $defaultBranch | Out-Null
    if ($LASTEXITCODE -ne 0) {
        return [pscustomobject][ordered]@{
            success = $false
            message = 'git push main failed.'
        }
    }

    return [pscustomobject][ordered]@{
        success = $true
        message = 'main branch updated'
    }
}

function Start-HermesTask {
    param(
        [string]$RootPath,
        [string]$UserInput,
        [string]$TaskId
    )

    $config = Get-HermesConfig -RootPath $RootPath
    if (-not $TaskId) {
        $TaskId = New-HermesTaskId
    }

    $state = [ordered]@{
        taskId = $TaskId
        userInput = $UserInput
        status = 'queued'
        progress = 0
        retries = 0
        createdAt = Get-Date -Format o
        updatedAt = Get-Date -Format o
        costBudget = $config.brain.maxTokenBudgetPerTask
        costUsed = 0
        pendingConfirmation = $null
        branchName = "{0}{1}" -f $config.github.taskBranchPrefix, $TaskId
        brain = $null
        analysis = $null
        plan = $null
        execution = $null
        review = $null
    }

    Save-HermesState -RootPath $RootPath -State $state
    Write-HermesEvent -RootPath $RootPath -TaskId $TaskId -Stage 'queued' -Message 'task created' -Data $state

    $memory = Get-GitNexusMemory -RootPath $RootPath
    $state.progress = 10
    Set-HermesStatus -RootPath $RootPath -State $state -Status 'analyzing' -Message 'GitNexus memory loaded'

    $brainSelection = Select-BrainProvider -UserInput $UserInput -Budget $state.costBudget -Memory $memory
    $analysis = Invoke-BrainAnalysis -Provider $brainSelection.provider -UserInput $UserInput -Memory $memory
    $state.brain = $brainSelection
    $state.analysis = $analysis
    $state.costUsed += $brainSelection.estimatedCost
    $state.progress = 25
    Write-HermesEvent -RootPath $RootPath -TaskId $TaskId -Stage 'brain_selected' -Message ("brain provider selected: {0}" -f $brainSelection.provider) -Data $brainSelection

    $plan = Invoke-RecursiveMasPlan -TaskId $TaskId -Analysis $analysis -MaxRounds 3
    $state.plan = $plan
    $state.progress = 40
    Set-HermesStatus -RootPath $RootPath -State $state -Status 'planning' -Message 'RecursiveMAS plan completed'

    $execution = Invoke-TraeMcpTask -RootPath $RootPath -TaskId $TaskId -BranchName $state.branchName -Plan $plan -UserInput $UserInput
    $state.execution = $execution
    $state.progress = 65
    Set-HermesStatus -RootPath $RootPath -State $state -Status 'executing' -Message 'TRAE MCP execution completed'

    $needsConfirmation = $config.security.requireConfirmationForGitPush
    if ($needsConfirmation) {
        Request-SafetyConfirmation -RootPath $RootPath -State $state -ActionName 'git push' | Out-Null
        $state.review = [ordered]@{
            decision = 'paused'
            summary = 'task is paused at the secure git push checkpoint'
        }
        Save-HermesState -RootPath $RootPath -State $state
        return $state
    }

    $review = Invoke-BrainReview -Provider $config.brain.reviewProvider -State $state
    $state.review = $review
    $state.progress = 85
    Set-HermesStatus -RootPath $RootPath -State $state -Status 'reviewing' -Message 'brain review completed'

    if ($review.decision -ne 'approved') {
        if ($state.retries -lt 3) {
            $state.retries += 1
            Set-HermesStatus -RootPath $RootPath -State $state -Status 'retrying' -Message 'review failed, retry path entered'
        } else {
            Set-HermesStatus -RootPath $RootPath -State $state -Status 'paused_with_user_notified' -Message 'task paused after repeated failures'
            return $state
        }
    }

    Complete-LearningLoop -RootPath $RootPath -State $state -ReviewResult $review
    $state.progress = 100
    Set-HermesStatus -RootPath $RootPath -State $state -Status 'completed' -Message 'task completed'
    Set-HermesStatus -RootPath $RootPath -State $state -Status 'archived' -Message 'task archived and system returned to idle'
    return $state
}

function Invoke-HermesHeartbeat {
    param([string]$RootPath)
    $states = Get-ChildItem -Path (Join-Path $RootPath 'runtime\state') -Filter '*.json' -ErrorAction SilentlyContinue | ForEach-Object {
        Get-Content $_.FullName -Raw | ConvertFrom-Json
    }
    $taskStates = @($states | Where-Object { $_.PSObject.Properties.Name -contains 'status' -and $_.PSObject.Properties.Name -contains 'taskId' })
    $active = @($taskStates | Where-Object { $_.status -notin @('archived','completed') })
    $dashboard = [ordered]@{
        system = if ($active.Count -gt 0) { 'running' } else { 'idle' }
        activeTasks = $active
        lastHeartbeat = Get-Date -Format o
    }
    $dashboard | ConvertTo-Json -Depth 10 | Set-Content -Path (Join-Path $RootPath 'dashboard\status.json') -Encoding utf8
    Add-Content -Path (Join-Path $RootPath 'AI_CONVERSATION_LOG.md') -Value ("- [{0}] [HEARTBEAT] system={1} activeTasks={2}" -f (Get-Date -Format 'yyyy-MM-ddTHH:mm:ssK'), $dashboard.system, $active.Count)
    return $dashboard
}

function Confirm-HermesTask {
    param(
        [string]$RootPath,
        [string]$TaskId,
        [string]$Action = ''
    )

    $config = Get-HermesConfig -RootPath $RootPath
    $state = Get-HermesState -RootPath $RootPath -TaskId $TaskId
    if (-not $Action -or $Action -eq 'auto') {
        $Action = if ($state.pendingConfirmation) { [string]$state.pendingConfirmation } else { 'git push' }
    }

    if ($Action -eq 'git push') {
        $pushResult = Invoke-HermesGitPush -RootPath $RootPath -State $state -Config $config
        $pushMessage = $pushResult.message
        $pushSuccess = [bool]$pushResult.success
        Write-HermesEvent -RootPath $RootPath -TaskId $TaskId -Stage 'delivery' -Message $pushMessage -Data $pushResult
        if (-not $pushSuccess) {
            Set-HermesStatus -RootPath $RootPath -State $state -Status 'paused_with_user_notified' -Message $pushMessage
            return $state
        }

        $review = Invoke-BrainReview -Provider $config.brain.reviewProvider -State $state
        $state.review = $review
        $state.progress = 85
        Set-HermesStatus -RootPath $RootPath -State $state -Status 'reviewing' -Message 'brain review completed after git push'

        if ($config.security.requireConfirmationForMerge) {
            $state.pendingConfirmation = 'merge'
            Set-HermesStatus -RootPath $RootPath -State $state -Status 'awaiting_user_confirmation' -Message 'waiting for user confirmation: merge'
            return $state
        }

        $Action = 'merge'
    }

    if ($Action -eq 'merge') {
        $mergeResult = Invoke-HermesMerge -RootPath $RootPath -State $state -Config $config
        $mergeMessage = $mergeResult.message
        $mergeSuccess = [bool]$mergeResult.success
        Write-HermesEvent -RootPath $RootPath -TaskId $TaskId -Stage 'merge' -Message $mergeMessage -Data $mergeResult
        if (-not $mergeSuccess) {
            Set-HermesStatus -RootPath $RootPath -State $state -Status 'paused_with_user_notified' -Message $mergeMessage
            return $state
        }

        $state.pendingConfirmation = $null
        Complete-LearningLoop -RootPath $RootPath -State $state -ReviewResult $state.review
        $state.progress = 100
        Set-HermesStatus -RootPath $RootPath -State $state -Status 'completed' -Message 'task completed'
        Set-HermesStatus -RootPath $RootPath -State $state -Status 'archived' -Message 'task archived and system returned to idle'
        return $state
    }

    throw "Unsupported confirmation action: $Action"
}

Export-ModuleMember -Function Get-HermesConfig, Get-HermesState, Start-HermesTask, Confirm-HermesTask, Invoke-HermesHeartbeat
