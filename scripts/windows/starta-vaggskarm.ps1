# Kinwall wall screen on Windows: starts the installed Kinwall app (Chrome's "Install" in the address
# bar) full screen at every sign-in, once the internet and Kinwall answer (waits 5 minutes at most).
# Install the app in Chrome first, then run in PowerShell as the normal user:
#   powershell -ExecutionPolicy Bypass -File starta-vaggskarm.ps1 -Adress https://kinwall.<ditt-namn>.workers.dev
param([Parameter(Mandatory = $true)][string]$Adress)
$ErrorActionPreference = 'Stop'
$Adress = $Adress.TrimEnd('/')
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
if (-not (Test-Path $chrome)) { $chrome = "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe" }
if (-not (Test-Path $chrome)) { throw 'Hittar inte Chrome. Installera Google Chrome först.' }

# The installed app's shortcut holds its --app-id.
$sh = New-Object -ComObject WScript.Shell
$roots = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))
$lnk = Get-ChildItem $roots -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue |
  ForEach-Object { $s = $sh.CreateShortcut($_.FullName); if ($s.Arguments -match '--app-id=(\w+)' -and $_.BaseName -match 'Kinwall') { $s } } |
  Select-Object -First 1
if (-not $lnk) { throw 'Hittar ingen installerad Kinwall-app. Öppna Kinwall i Chrome och tryck på Installera-ikonen i adressfältet först.' }
$appArgs = "$($lnk.Arguments) --start-fullscreen"
Write-Host "Kinwall-appen: $appArgs"

$dir = Join-Path $env:LOCALAPPDATA 'kinwall-start'
New-Item -ItemType Directory -Force $dir | Out-Null
$starter = Join-Path $dir 'starta-kinwall.ps1'
@"
`$deadline = (Get-Date).AddMinutes(5)
while ((Get-Date) -lt `$deadline) {
  try { if ((Invoke-WebRequest '$Adress/api/health' -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200) { break } } catch { }
  Start-Sleep -Seconds 3
}
Start-Process '$chrome' -ArgumentList '$appArgs'
"@ | Set-Content $starter -Encoding UTF8

$user = "$env:USERDOMAIN\$env:USERNAME"
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$trigger.Delay = 'PT10S'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$starter`""
Register-ScheduledTask -TaskName 'Kinwall vaggskarm' -Trigger $trigger -Action $action -Settings $set -Principal $principal -Force | Out-Null
Write-Host 'Klart. Vid nästa inloggning startar Kinwall som app i helskärm, när internet fungerar.'
Write-Host 'Prova nu:  Start-ScheduledTask "Kinwall vaggskarm"'
