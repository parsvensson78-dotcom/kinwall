# Installs the Sonos home-network helper (node-sonos-http-api) for Kinwall on this computer,
# and starts it hidden at every sign-in. Run in PowerShell as the normal user:
#   powershell -ExecutionPolicy Bypass -File installera-sonos-hjalpare.ps1
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'sonos-helper'
$node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
$npm = Join-Path $env:ProgramFiles 'nodejs\npm.cmd'

if (-not (Test-Path $node)) {
  # Portabel Node.js 22 i användarens mapp: ingen installerare, ingen administratör.
  $nodeDir = Join-Path $env:LOCALAPPDATA 'nodejs-portable'
  $node = Join-Path $nodeDir 'node.exe'
  $npm = Join-Path $nodeDir 'npm.cmd'
  if (-not (Test-Path $node)) {
    Write-Host 'Hämtar portabel Node.js 22...'
    $base = 'https://nodejs.org/dist/latest-v22.x/'
    $sums = (Invoke-WebRequest ($base + 'SHASUMS256.txt') -UseBasicParsing).Content
    $line = ($sums -split "`n") | Where-Object { $_ -match 'node-v[\d.]+-win-x64\.zip$' } | Select-Object -First 1
    $hash, $file = ($line.Trim() -split '\s+')
    $nzip = Join-Path $env:TEMP $file
    Invoke-WebRequest ($base + $file) -OutFile $nzip -UseBasicParsing
    if ((Get-FileHash $nzip -Algorithm SHA256).Hash.ToLower() -ne $hash.ToLower()) { throw 'Node.js-filen stämmer inte med kontrollsumman.' }
    $ntmp = Join-Path $env:TEMP 'node-portable'
    if (Test-Path $ntmp) { Remove-Item $ntmp -Recurse -Force }
    Expand-Archive $nzip $ntmp
    if (Test-Path $nodeDir) { Remove-Item $nodeDir -Recurse -Force }
    Move-Item (Join-Path $ntmp ($file -replace '\.zip$','')) $nodeDir
  }
  $env:Path = "$nodeDir;$env:Path"
}

Write-Host 'Hämtar node-sonos-http-api (låst version 3776f0e)...'
$zip = Join-Path $env:TEMP 'sonos-http-api.zip'
Invoke-WebRequest -UseBasicParsing 'https://codeload.github.com/jishi/node-sonos-http-api/zip/3776f0ee2261c924c7b7204de121a38100a08ca7' -OutFile $zip
$tmp = Join-Path $env:TEMP 'sonos-http-api'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
Expand-Archive $zip $tmp
if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
Move-Item (Join-Path $tmp 'node-sonos-http-api-3776f0ee2261c924c7b7204de121a38100a08ca7') $dir
'{ "ip": "127.0.0.1", "port": 5005 }' | Set-Content (Join-Path $dir 'settings.json') -Encoding ASCII

Write-Host 'Installerar beroenden (tar en minut)...'
Push-Location $dir
& $npm install --omit=dev --no-audit --no-fund
Pop-Location

Write-Host 'Lägger in autostart...'
$startup = [Environment]::GetFolderPath('Startup')
$vbs = Join-Path $startup 'sonos-helper.vbs'
@"
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "$dir"
sh.Run """$node"" server.js", 0, False
"@ | Set-Content $vbs -Encoding ASCII

Write-Host 'Startar hjälparen...'
Start-Process wscript.exe -ArgumentList "`"$vbs`""
Start-Sleep -Seconds 8
try { (Invoke-RestMethod 'http://localhost:5005/zones') | ForEach-Object { $_.members.roomName } | Write-Host }
catch { Write-Host 'Hjälparen svarar inte än. Vänta en stund och öppna http://localhost:5005/zones i Chrome.' }
Write-Host 'Klart. Om Windows frågar om brandväggen för Node.js: tillåt privata nätverk.'
