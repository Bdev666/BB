# Real Windows check of a built installer (GitHub windows runner): fresh install + start, then the selected old version -> new version over the top
# with the old data kept. Mock data only (no game login, no real Telegram KEY). Exits non-zero with the reason on any failure.
#   pwsh tools/win-install-test.ps1 -Setup dist\BinderDash-Setup-2.1.0.exe -Version 2.1.0 -OldVersion 2.0.8
param([Parameter(Mandatory)][string]$Setup, [Parameter(Mandatory)][string]$Version, [string]$OldVersion = '2.0.8', [string]$Repo = 'Bdev666/BB', [switch]$SkipFresh)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $env:LOCALAPPDATA 'Programs\BinderDash\BinderDash.exe'   # oneClick=false, perMachine=false: per-user folder
$data = Join-Path $env:APPDATA 'BinderDash'
$log = Join-Path $data 'logs\binderdash.log'
function Fail($m) { Write-Host "::error::$m"; if (Test-Path $log) { Get-Content $log -Tail 40 }; exit 1 }
function Install($file) {
  $p = Start-Process -FilePath $file -ArgumentList '/S' -Wait -PassThru
  if ($p.ExitCode -ne 0) { Write-Host "installer $file exit code $($p.ExitCode), trying once more"; Start-Sleep 10; $p = Start-Process -FilePath $file -ArgumentList '/S' -Wait -PassThru }
  if ($p.ExitCode -ne 0) { Fail "installer $file exit code $($p.ExitCode) (twice)" }
  if (-not (Test-Path $exe)) { Fail "after installing $file there is no $exe" }
}
function Stop-App { Get-Process BinderDash -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3 }
function Run-App($want, $secs = 25) {
  Stop-App; $p = Start-Process -FilePath $exe -PassThru; Start-Sleep $secs
  $alive = Get-Process -Id $p.Id -ErrorAction SilentlyContinue
  if (-not $alive) { Fail "BinderDash $want closed by itself within $secs s (exit $($p.ExitCode))" }
  if (-not (Test-Path $log)) { Fail "BinderDash $want started but wrote no log at $log" }
  $start = Select-String -Path $log -Pattern "BinderDash $([regex]::Escape($want)) start" | Select-Object -Last 1
  if (-not $start) { Fail "the log has no 'BinderDash $want start' line" }
  $err = Select-String -Path $log -Pattern '\[error\]' | Where-Object { $_.LineNumber -gt $start.LineNumber }
  Write-Host "running: BinderDash $want (pid $($p.Id)) · $($start.Line)"
  if ($err) { Write-Host "log errors after start:"; $err | ForEach-Object { Write-Host "  $($_.Line)" } }
  Stop-App
}
$ver = (Get-Item $Setup).VersionInfo
Write-Host "installer: $Setup $([math]::Round((Get-Item $Setup).Length / 1MB, 1)) MB"

# 1) fresh install on a machine without BinderDash
if (!$SkipFresh) {
  Stop-App; if (Test-Path $data) { Remove-Item $data -Recurse -Force }
  Install $Setup
  $pv = (Get-Item $exe).VersionInfo.ProductVersion
  if ($pv -notlike "$Version*") { Fail "installed exe says $pv, not $Version" }
  Run-App $Version
  Write-Host "PASS fresh install $Version"
}

# 2) the old version, with data, then the new installer over it
$un = Join-Path $env:LOCALAPPDATA 'Programs\BinderDash\Uninstall BinderDash.exe'
if (Test-Path $un) {
  # the NSIS uninstaller copies itself to %TEMP% and returns at once: wait until that copy is gone and the program is removed
  Start-Process -FilePath $un -ArgumentList '/S' -Wait
  for ($i = 0; $i -lt 90 -and ((Test-Path $exe) -or (Get-Process | Where-Object { $_.Name -like 'Un_*' -or $_.Name -like 'Au_*' -or $_.Name -like '*Uninstall*' })); $i++) { Start-Sleep 1 }
  if (Test-Path $exe) { Fail "uninstalling the fresh install did not remove $exe within 90 s" }
  Start-Sleep 3
}
if (Test-Path $data) { Remove-Item $data -Recurse -Force }
$old = Join-Path $env:RUNNER_TEMP "BinderDash-Setup-$OldVersion.exe"
Invoke-WebRequest "https://github.com/$Repo/releases/download/v$OldVersion/BinderDash-Setup-$OldVersion.exe" -OutFile $old
Install $old
if ((Get-Item $exe).VersionInfo.ProductVersion -notlike "$OldVersion*") { Fail "old install is not $OldVersion" }
Run-App $OldVersion
$cfgPath = Join-Path $data 'config.json'
# the app writes config.json on its first save (adding an account, changing a setting): what a 2.0.8 user has after setting it up
$cfg = if (Test-Path $cfgPath) { Get-Content $cfgPath -Raw | ConvertFrom-Json } else { [pscustomobject]@{} }
$cfg | Add-Member -NotePropertyName accounts -NotePropertyValue @(@{ id = 1; name = 'ทดสอบ A' }, @{ id = 2; name = 'ทดสอบ B' }) -Force
$cfg | Add-Member -NotePropertyName nextId -NotePropertyValue 3 -Force
if (-not $cfg.settings) { $cfg | Add-Member -NotePropertyName settings -NotePropertyValue ([pscustomobject]@{}) -Force }
$cfg.settings | Add-Member -NotePropertyName installTestMarker -NotePropertyValue "kept-$OldVersion" -Force
$cfg.settings | Add-Member -NotePropertyName telegram -NotePropertyValue ([pscustomobject]@{ token = ''; chatId = '4242' }) -Force
[IO.File]::WriteAllText($cfgPath, ($cfg | ConvertTo-Json -Depth 30), [Text.UTF8Encoding]::new($false))
New-Item -ItemType Directory -Force (Join-Path $data 'journal') | Out-Null
Set-Content (Join-Path $data 'journal\install-test.jsonl') '{"t":1,"a":{}}'
Run-App $OldVersion 15   # the old app reads and re-saves it
Install $Setup
$pv = (Get-Item $exe).VersionInfo.ProductVersion
if ($pv -notlike "$Version*") { Fail "after the update the exe says $pv, not $Version" }
Run-App $Version
$after = Get-Content $cfgPath -Raw | ConvertFrom-Json
$names = ($after.accounts | ForEach-Object { $_.name }) -join ','
if ($names -ne 'ทดสอบ A,ทดสอบ B') { Fail "accounts after the update: '$names'" }
if ($after.settings.installTestMarker -ne "kept-$OldVersion") { Fail "a setting from $OldVersion was lost" }
if ($after.settings.telegram.chatId -ne '4242') { Fail 'the Telegram chat id was lost' }
if (-not (Test-Path (Join-Path $data 'journal\install-test.jsonl'))) { Fail "the journal from $OldVersion was lost" }
Write-Host "PASS update ${OldVersion} -> ${Version}: accounts '$names', settings, Telegram chat id and journal kept"
