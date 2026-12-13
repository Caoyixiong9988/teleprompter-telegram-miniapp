<#
.SYNOPSIS
  在电脑端打开 ScriptDeck 运营后台（订阅 / 退款 / 用户）。
.DESCRIPTION
  日常直接运行：打开干净 URL，服务端用 7 天 HttpOnly Cookie 鉴权，
  页面每 15 秒自动刷新（也可点「立即刷新」），F5 不会再 403。
  首次使用或 Cookie 过期后运行一次：-Login，从本地密钥文件读取密钥并带一次 URL 参数；
  页面会立刻把 URL 清干净，密钥不留在浏览器历史里。
.EXAMPLE
  powershell -File .\tools\open-admin.ps1
  powershell -File .\tools\open-admin.ps1 -Login
#>
param([switch]$Login)

$ErrorActionPreference = 'Stop'
$url = 'https://teleprompter-49y.pages.dev/api/admin'
$profileDir = Join-Path $env:USERPROFILE '.workbuddy\edge-admin-profile'

if ($Login) {
  $secretPath = Join-Path $env:USERPROFILE '.workbuddy\admin-secret.txt'
  if (-not (Test-Path $secretPath)) { throw "找不到密钥文件：$secretPath" }
  $adminSecret = (Get-Content $secretPath -Raw).Trim()
  if (-not $adminSecret) { throw "密钥文件为空：$secretPath" }
  $url = $url + '?adminSecret=' + [uri]::EscapeDataString($adminSecret)
}

if (-not (Test-Path $profileDir)) { New-Item -ItemType Directory -Path $profileDir -Force | Out-Null }
$edgeArgs = @("--user-data-dir=$profileDir", '--new-window', $url)
Start-Process msedge -ArgumentList $edgeArgs

Write-Host '后台已在独立 Edge 配置中打开；日常保持这个标签页即可自动刷新。'
if ($Login) { Write-Host '本次带密钥进入，页面已自动清除地址栏参数；之后请用不带 -Login 的命令打开。' }
