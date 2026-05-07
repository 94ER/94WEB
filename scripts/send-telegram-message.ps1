param(
    [string]$Text = '',

    [string]$TextBase64 = '',

    [string]$ChatId = '',

    [string]$ReplyMarkupJson = '',

    [string]$ReplyMarkupBase64 = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-utf8.ps1')
. (Join-Path $PSScriptRoot 'load-env.ps1')

if (-not $env:TELEGRAM_BOT_TOKEN) {
    throw 'TELEGRAM_BOT_TOKEN is missing.'
}

if ($TextBase64) {
    $Text = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($TextBase64))
}

if (-not $Text) {
    throw 'Text or TextBase64 is required.'
}

$root = Split-Path -Parent $PSScriptRoot
$sessionPath = Join-Path $root 'runtime\state\chat-session.json'

if (-not $ChatId) {
    if (-not (Test-Path $sessionPath)) {
        throw 'Chat session not found. Please send a message to the bot first.'
    }

    $session = Get-Content $sessionPath -Raw | ConvertFrom-Json
    if (-not $session.chatId) {
        throw 'chatId is missing in chat-session.json.'
    }
    $ChatId = [string]$session.chatId
}

$uri = "https://api.telegram.org/bot$($env:TELEGRAM_BOT_TOKEN)/sendMessage"
$body = [ordered]@{
    chat_id = $ChatId
    text = $Text
}

if ($ReplyMarkupBase64) {
    $ReplyMarkupJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($ReplyMarkupBase64))
}

if ($ReplyMarkupJson) {
    $replyMarkupObject = $ReplyMarkupJson | ConvertFrom-Json
    $body.reply_markup = $replyMarkupObject
}

$jsonBody = $body | ConvertTo-Json -Compress -Depth 20
$jsonBytes = [System.Text.Encoding]::UTF8.GetBytes($jsonBody)
$result = Invoke-RestMethod -Method Post -Uri $uri -Body $jsonBytes -ContentType 'application/json; charset=utf-8'
$result | ConvertTo-Json -Depth 8
