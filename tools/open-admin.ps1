<#
.SYNOPSIS
  在电脑端打开 ScriptDeck 运营后台（订阅 / 退款 / 用户）。
.DESCRIPTION
  日常直接运行：打开干净 URL，服务端用 7 天 HttpOnly Cookie 鉴权，
  页面每 15 秒自动刷新（也可点「立即刷新」），F5 不会再 403。
  首次使用或 Cookie 过期后运行一次：-Login，从本地密钥文件读取密钥并带一次 URL 参数；
  页面会立刻把 URL 清干净，密钥不留在浏览器历史里。
  -DryRun 只解析路径并打印将要打开的 URL（密钥打码），不启动浏览器，用于检查环境。
.EXAMPLE
  powershell -File .\tools\open-admin.ps1
  powershell -File .\tools\open-admin.ps1 -Login
  powershell -File .\tools\open-admin.ps1 -DryRun
#>
param([switch]$Login, [switch]$DryRun)

$ErrorActionPreference = 'Stop'
$url = 'https://teleprompter-49y.pages.dev/api/admin'
$profileDir = Join-Path $env:USERPROFILE '.workbuddy\edge-admin-profile'

# 解析 Edge 可执行文件：PATH → App Paths 注册表 → 标准安装路径
function Resolve-Edge {
  $found = Get-Command msedge.exe -ErrorAction SilentlyContinue
  if ($found) { return $found.Source }
  $appKeys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe'
  )
  foreach ($key in $appKeys) {
    if (Test-Path $key) {
      $p = (Get-ItemProperty -Path $key).'(default)'
      if ($p -and (Test-Path $p)) { return $p }
    }
  }
  foreach ($p in @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
  )) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  return $null
}

$edgeExe = Resolve-Edge
if (-not $edgeExe) { throw '找不到 Microsoft Edge 可执行文件；请确认已安装 Edge。' }

if ($Login) {
  $secretPath = Join-Path $env:USERPROFILE '.workbuddy\admin-secret.txt'
  if (-not (Test-Path $secretPath)) { throw "找不到密钥文件：$secretPath" }
  $adminSecret = (Get-Content $secretPath -Raw).Trim()
  if (-not $adminSecret) { throw "密钥文件为空：$secretPath" }
  $url = $url + '?adminSecret=' + [uri]::EscapeDataString($adminSecret)
}

if (-not (Test-Path $profileDir)) { New-Item -ItemType Directory -Path $profileDir -Force | Out-Null }

# 独立配置目录首次启动会弹欢迎向导，加 --no-first-run / --no-default-browser-check 跳过
$edgeArgs = @("--user-data-dir=$profileDir", '--new-window', '--no-first-run', '--no-default-browser-check', $url)

if ($DryRun) {
  $shown = $url
  if ($shown.Contains('adminSecret=')) { $shown = $shown -replace 'adminSecret=[^&]+', 'adminSecret=***' }
  Write-Host "EDGE_EXE=$edgeExe"
  Write-Host "PROFILE_DIR=$profileDir"
  Write-Host "URL=$shown"
  Write-Host 'DRYRUN_OK（未启动浏览器）'
  exit 0
}

Start-Process -FilePath $edgeExe -ArgumentList $edgeArgs
Write-Host '后台已在独立 Edge 配置中打开；日常保持这个标签页即可自动刷新。'
if ($Login) { Write-Host '本次带密钥进入，页面已自动清除地址栏参数；之后请用不带 -Login 的命令打开。' }
