Set-StrictMode -Version Latest

function Select-BrainProvider {
    param(
        [string]$UserInput,
        [int]$Budget,
        $Memory
    )

    $complexity = if ($UserInput.Length -gt 80) { 0.8 } elseif ($UserInput.Length -gt 30) { 0.5 } else { 0.3 }
    $provider = if ($complexity -ge 0.7) { 'openai' } elseif ($Budget -lt 50000) { 'deepseek' } else { 'openai' }
    [ordered]@{
        provider = $provider
        complexity = $complexity
        estimatedCost = [math]::Round(($complexity * 12000), 0)
        reason = 'selected by complexity and budget'
    }
}

function Invoke-BrainAnalysis {
    param(
        [string]$Provider,
        [string]$UserInput,
        $Memory
    )
    [ordered]@{
        provider = $Provider
        summary = "High-level analysis for task: $UserInput"
        architecture = @(
            'Hermes creates task and state machine',
            'GitNexus loads memory and decisions',
            'RecursiveMAS refines an executable plan',
            'TRAE runs through MCP only',
            'Brain performs final review and learning loop'
        )
        risks = @(
            'missing external API credentials',
            'missing Git Node.js Python on host',
            'real TRAE MCP connector not attached yet'
        )
        acceptance = @(
            'task has unique id',
            'events are written',
            'skill template is updated',
            'system returns to idle or recoverable pause'
        )
    }
}

function Invoke-BrainReview {
    param(
        [string]$Provider,
        $State
    )
    $decision = if ($State.execution.status -eq 'executed') { 'approved' } else { 'changes_requested' }
    [ordered]@{
        provider = $Provider
        decision = $decision
        summary = if ($decision -eq 'approved') { 'Execution result is acceptable for closed-loop handoff.' } else { 'Execution result needs retry or replanning.' }
    }
}

Export-ModuleMember -Function Select-BrainProvider, Invoke-BrainAnalysis, Invoke-BrainReview
