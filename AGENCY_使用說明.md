# Agency 使用說明

## 這是什麼

我已經把 `agency-agents` 安裝到：

- `third_party/agency-agents`

這是一套現成的 AI 專家 agents 資料庫，我另外幫你做了中文化入口，方便你直接查找、推薦和產生啟動提示。

## 最接進telegram簡單的用法

### 方式 1：直接開中文選單

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-agency.ps1
```

### 方式 2：用 npm 開啟

```powershell
npm run agency
```

## 常用指令

### 列出全部 agents

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-agency.ps1 list
```

### 看熱門 agents

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-agency.ps1 popular
```

### 依需求推薦 agents

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-agency.ps1 recommend 幫我做一個公司形象網站
```

### 搜尋特定 agent

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-agency.ps1 search 後端
```

### 產生可複製的啟動提示

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-agency.ps1 prompt "Backend Architect" 幫我規劃 API 與資料庫
```

產生後的提示會自動保存到：

- `runtime/agency/last-agency-prompt.txt`

## 我建議你怎麼用

- 單一任務：用 `recommend`
- 找人選：用 `search`
- 要整體流程：用 `nexus`
- 不想記指令：直接跑 `start-agency.ps1`

## 適合你的起手式

如果你現在只是想快速上手，先用這個：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-agency.ps1 recommend 幫我規劃一個閉環 AI 工程團隊的網站與後端架構
```

