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

Write-Host 'Rättar Spotify-uppspelningen för Sonos S2...'
# Original lib/actions/spotify.js sends sn=1 and old item ids, which current Sonos S2
# speakers reject with a 500. This version matches what the Sonos app sends, and
# "now" replaces the queue so old queued songs don't start instead.
@'
'use strict';
// Patched for Kinwall: Sonos S2 + Spotify (sid 9 / service type 2311).
// Item ids follow SoCo's share-link plugin: track 00032020, album 1004206c, playlist 1006206c.

const SID = process.env.SPOTIFY_SID || '9';
const SERVICE_TYPE = process.env.SPOTIFY_SERVICE_TYPE || '2311';
const SN = process.env.SPOTIFY_SN || '2';
const ACCOUNT = process.env.SPOTIFY_ACCOUNT || '0';

const KINDS = {
  track: { prefix: '', key: '00032020', cls: 'object.item.audioItem.musicTrack' },
  album: { prefix: 'x-rincon-cpcontainer:1004206c', key: '1004206c', cls: 'object.container.album.musicAlbum' },
  playlist: { prefix: 'x-rincon-cpcontainer:1006206c', key: '1006206c', cls: 'object.container.playlistContainer' },
  artist: { prefix: 'x-rincon-cpcontainer:100e206c', key: '100e206c', cls: 'object.container.playlistContainer' },
};

function normalize(spotifyUri) {
  try { spotifyUri = decodeURIComponent(spotifyUri); } catch (e) { /* keep as is */ }
  // spotify:user:spotify:playlist:ID -> spotify:playlist:ID
  const m = /^spotify:user:[^:]+:playlist:(.+)$/.exec(spotifyUri);
  return m ? `spotify:playlist:${m[1]}` : spotifyUri;
}

function metadataFor(itemId, cls) {
  return `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="${itemId}" parentID="" restricted="true"><dc:title></dc:title><upnp:class>${cls}</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON${SERVICE_TYPE}_X_#Svc${SERVICE_TYPE}-${ACCOUNT}-Token</desc></item></DIDL-Lite>`;
}

function build(spotifyUri) {
  const norm = normalize(spotifyUri);
  const kind = norm.split(':')[1];
  const k = KINDS[kind];
  if (!k) throw new Error(`Unsupported Spotify URI: ${spotifyUri}`);
  const enc = encodeURIComponent(norm);
  const uri = kind === 'track'
    ? `x-sonos-spotify:${enc}?sid=${SID}&flags=8232&sn=${SN}`
    : `${k.prefix}${enc}`;
  return { uri, metadata: metadataFor(`${k.key}${enc}`, k.cls) };
}

function spotify(player, values) {
  const action = values[0];
  let built;
  try { built = build(values[1]); } catch (err) { return Promise.reject(err); }
  const { uri, metadata } = built;
  console.log('[spotify]', action, uri);
  const c = player.coordinator;
  // Runs one step and logs which step failed (once), then passes the error on.
  const step = (name, fn) => (prev) => Promise.resolve(prev).then(fn).catch((err) => {
    if (err && !err.spotifyStep) { err.spotifyStep = name; console.error(`[spotify] ${name} failed:`, err.message); }
    throw err;
  });

  if (action == 'queue') {
    return step('addURIToQueue', () => c.addURIToQueue(uri, metadata))();
  } else if (action == 'now') {
    // Replace the queue so the requested music starts, not whatever was queued before.
    return step('clearQueue', () => c.clearQueue())()
      .then(step('setAVTransport', () => c.setAVTransport(`x-rincon-queue:${c.uuid}#0`)))
      .then(step('addURIToQueue', () => c.addURIToQueue(uri, metadata)))
      .then(step('trackSeek', () => c.trackSeek(1)))
      .then(step('play', () => c.play()));
  } else if (action == 'next') {
    return step('addURIToQueue', () => c.addURIToQueue(uri, metadata, true, c.state.trackNo + 1))();
  }
}

module.exports = function (api) {
  api.registerAction('spotify', spotify);
};
'@ | Set-Content (Join-Path $dir 'lib\actions\spotify.js') -Encoding UTF8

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
