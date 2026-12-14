# Installs Kinwall's cast helper (kinwall-cast.py, http://127.0.0.1:5006) on this computer and
# starts it hidden at every sign-in. Run in PowerShell as the normal user:
#   powershell -ExecutionPolicy Bypass -File installera-cast-hjalpare.ps1
# It needs kinwall-cast.py in the same folder (both are in the repo's scripts/windows).
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'kinwall-cast'
$pyDir = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312'
$py = Join-Path $pyDir 'python.exe'
$pyw = Join-Path $pyDir 'pythonw.exe'

if (-not (Test-Path $py)) {
  Write-Host 'Hämtar Python 3.12 (bara för den här användaren, ingen administratör)...'
  $exe = Join-Path $env:TEMP 'python-3.12.10-amd64.exe'
  Invoke-WebRequest -UseBasicParsing 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe' -OutFile $exe
  $sig = Get-AuthenticodeSignature $exe
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Python Software Foundation') { throw 'Python-filen är inte signerad av Python Software Foundation.' }
  $p = Start-Process $exe -ArgumentList '/quiet','InstallAllUsers=0','PrependPath=0','Include_test=0','Include_launcher=0','Shortcuts=0' -Wait -PassThru
  if ($p.ExitCode -ne 0 -or -not (Test-Path $py)) { throw "Python-installationen misslyckades (kod $($p.ExitCode))." }
}

Write-Host 'Installerar catt (tar en minut)...'
& $py -m pip install --disable-pip-version-check --quiet --upgrade catt
if ($LASTEXITCODE -ne 0) { throw 'pip install catt misslyckades.' }
# Windows Smart App Control blocks unsigned compiled modules (.pyd), so use pure-Python builds
# of zeroconf and charset-normalizer, and protobuf's pure-Python implementation.
$env:SKIP_CYTHON = '1'
& $py -m pip install --disable-pip-version-check --quiet --force-reinstall --no-deps --no-binary zeroconf,charset-normalizer zeroconf charset-normalizer
if ($LASTEXITCODE -ne 0) { throw 'Rena Python-versioner av zeroconf/charset-normalizer gick inte att installera.' }
$env:PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION = 'python'
[Environment]::SetEnvironmentVariable('PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION', 'python', 'User')
& $py -c "import catt.api"
if ($LASTEXITCODE -ne 0) { throw 'catt går inte att ladda (se felet ovan).' }

New-Item -ItemType Directory -Force $dir | Out-Null
$local = Join-Path $PSScriptRoot 'kinwall-cast.py'
if (-not (Test-Path $local)) { throw 'Hittar inte kinwall-cast.py. Lägg den i samma mapp som det här skriptet.' }
Copy-Item $local (Join-Path $dir 'kinwall-cast.py') -Force

Write-Host 'Lägger in autostart (schemalagd uppgift)...'
$user = "$env:USERDOMAIN\$env:USERNAME"
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$action = New-ScheduledTaskAction -Execute $pyw -Argument 'kinwall-cast.py' -WorkingDirectory $dir
Register-ScheduledTask -TaskName 'Kinwall cast-hjalpare' -Trigger $trigger -Action $action -Settings $set -Principal $principal -Force | Out-Null

Write-Host 'Startar hjälparen...'
Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" | Where-Object { $_.CommandLine -match 'kinwall-cast' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Start-ScheduledTask -TaskName 'Kinwall cast-hjalpare'
Start-Sleep -Seconds 8
try { $tvs = Invoke-RestMethod 'http://localhost:5006/devices' -TimeoutSec 30; Write-Host "TV-apparater: $($tvs -join ', ')" }
catch { Write-Host 'Hjälparen svarar inte än. Vänta en stund och öppna http://localhost:5006/devices i Chrome.' }
Write-Host 'Klart. Om Windows frågar om brandväggen för Python: tillåt privata nätverk.'
