param([switch]$NoOpen)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$distIndex = Join-Path $root 'web\dist\index.html'
if (-not (Test-Path -LiteralPath $distIndex)) {
  Write-Host '[ARK-9] web\dist not found, running npm run build...'
  Push-Location (Join-Path $root 'web')
  npm run build
  Pop-Location
}

$exe = Join-Path $root 'server\target\release\ark9-server.exe'
if (-not (Test-Path -LiteralPath $exe)) {
  Write-Host '[ARK-9] server binary not found, running cargo build --release...'
  $env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path
  Push-Location (Join-Path $root 'server')
  cargo build --release
  Pop-Location
}

$url = 'http://127.0.0.1:8787/'
$listening = $false
try {
  $client = New-Object System.Net.Sockets.TcpClient
  $client.Connect('127.0.0.1', 8787)
  $listening = $true
  $client.Close()
} catch { $listening = $false }

if (-not $listening) {
  Write-Host '[ARK-9] starting Rust preview server at http://127.0.0.1:8787/ ...'
  $distDir = Join-Path $root 'web\dist'
  Start-Process -FilePath $exe -ArgumentList @('--dist', $distDir, '--host', '127.0.0.1', '--port', '8787') -WorkingDirectory (Join-Path $root 'server') -WindowStyle Hidden
  Start-Sleep -Milliseconds 1200
} else {
  Write-Host '[ARK-9] port 8787 already served, reusing it.'
}

if (-not $NoOpen) { Start-Process $url }
Write-Host "[ARK-9] Preview URL: $url   (stop server: Get-Process ark9-server | Stop-Process -Force)"