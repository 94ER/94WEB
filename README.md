# Closed Loop AI Engineering Team

This repository is the single-root deployment for the AI engineering team.
All components live under one root folder so task state, memory, logs, and repos stay consistent.

## Components
- hermes: orchestrator and state machine
- brain: analysis and review router
- gitnexus: shared memory store
- trae_mcp_gateway: MCP-only execution gateway for TRAE
- recursive_mas: recursive planning layer
- runtime: state, checkpoints, and events
- dashboard: current status output
- scripts: bootstrap and runtime entrypoints

## Current Scope
This environment does not yet have Git, Node.js, or Python installed.
Because of that, real GitHub delivery and real chat bot integration are scaffolded but not yet active.
The PowerShell closed-loop prototype is active and testable locally.

## Quick Start
```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\bootstrap.ps1
.\scripts\invoke-task.ps1 -UserInput "Add login flow"
.\scripts\heartbeat.ps1
```
