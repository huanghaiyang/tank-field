param([switch]$NoOpen)
# ARK-9「棱镜」预览站启动器（纯前端单机，无后端）：
#   1) 若 web\dist 不存在则执行 npm run build
#   2) 用 Vite 内置预览服务器（vite preview）静态托管 web\dist → http://127.0.0.1:4173/
#   3) 打开浏览器；火控 / 弹道全部由浏览器本地求解，不访问任何 /api 接口
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$web = Join-Path $root 'web'
Set-Location $web

$distIndex = Join-Path $web 'dist\index.html'
if (-not (Test-Path -LiteralPath $distIndex)) {
  Write-Host '[ARK-9] web\dist not found, running npm run build...'
  npm run build
}

$url = 'http://127.0.0.1:4173/'
$listening = $false
try {
  $client = New-Object System.Net.Sockets.TcpClient
  $client.Connect('127.0.0.1', 4173)
  $listening = $true
  $client.Close()
} catch { $listening = $false }

if (-not $listening) {
  Write-Host '[ARK-9] starting Vite preview server (static dist, no backend) at http://127.0.0.1:4173/ ...'
  Start-Process -FilePath 'cmd.exe' -ArgumentList @('/c', 'npm run preview -- --port 4173 --strictPort') -WorkingDirectory $web -WindowStyle Minimized
  Start-Sleep -Milliseconds 2000
} else {
  Write-Host '[ARK-9] port 4173 already served, reusing it.'
}

if (-not $NoOpen) { Start-Process $url }
Write-Host "[ARK-9] Preview URL: $url   (single-player, pure frontend — no server API)"