# Installs the newest released SpotLootWin, leaves it open, and runs the installer in -New over it, silently, the way an
# update does. Passes when the installer finishes by itself, the open app was closed, and the new files are in place.
# Meant for GitHub's Windows machines: it installs and removes SpotLootWin for the current user.
param([Parameter(Mandatory)][string]$New, [string]$Repo = "SpotLootWin/spotlootwin")
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:LOCALAPPDATA "Programs\SpotLootWin"; $exe = Join-Path $dir "SpotLootWin.exe"; $asar = Join-Path $dir "resources\app.asar"
$tmp = Join-Path ([IO.Path]::GetTempPath()) "slw-update-test"; New-Item -ItemType Directory -Force $tmp | Out-Null
function Setup($file, $setupArgs) {
  # As on a normal PC: PowerShell 7's own module path (this script's) breaks the older PowerShell that installers use.
  $mods = $env:PSModulePath; $env:PSModulePath = [Environment]::GetEnvironmentVariable("PSModulePath", "Machine")
  $p = Start-Process $file -ArgumentList $setupArgs -PassThru; $null = $p.Handle
  $env:PSModulePath = $mods
  if (-not $p.WaitForExit(150000)) { $p.Kill($true); return "stuck" }
  return $p.ExitCode
}
function Running { @(Get-Process SpotLootWin -ErrorAction SilentlyContinue) }
$tag = gh api "repos/$Repo/releases?per_page=20" --jq '[.[] | select(.assets | any(.name | test("^SpotLootWin-Setup-.*[.]exe$")))][0].tag_name'
gh release download $tag --repo $Repo --pattern "SpotLootWin-Setup-*.exe" --dir $tmp --clobber
$old = (Get-ChildItem $tmp -Filter "SpotLootWin-Setup-*.exe" | Select-Object -First 1).FullName
$failed = $false
foreach ($case in "app", "leftover") {
  $code = Setup $old "/S"; if ($code -ne 0 -or -not (Test-Path $exe)) { Write-Host "Could not install $tag first ($code)"; exit 1 }
  $before = (Get-FileHash $asar).Hash
  if ($case -eq "app") { Start-Process $exe -ArgumentList "--hidden"; Start-Sleep 25 }
  else {
    # One SpotLootWin.exe that never ends and holds its files, as when the app is stuck while quitting.
    $js = Join-Path $tmp "stay.js"; Set-Content $js "require('fs').readFileSync(process.resourcesPath + '/app.asar/package.json'); setInterval(() => {}, 1000);"
    $env:ELECTRON_RUN_AS_NODE = "1"; Start-Process $exe -ArgumentList "`"$js`""; $env:ELECTRON_RUN_AS_NODE = $null; Start-Sleep 5
  }
  $open = Running; if (-not $open.Count) { Write-Host "$($case): the old app did not stay open, nothing was tested"; exit 1 }
  $t = Get-Date; $code = Setup $New "/S --updated"; $secs = [int]((Get-Date) - $t).TotalSeconds
  $left = @(Running | Where-Object { $open.Id -contains $_.Id }).Count
  $changed = (Test-Path $asar) -and (Get-FileHash $asar).Hash -ne $before
  $ok = $code -eq 0 -and $left -eq 0 -and $changed
  Write-Host "$($case): $(if ($ok) { 'passed' } else { 'FAILED' }) (over $tag, $($open.Count) processes open; installer ended with $code after $secs s; $left still open; new files: $changed)"
  if (-not $ok) { $failed = $true }
  Running | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 2
}
$un = Join-Path $dir "Uninstall SpotLootWin.exe"; if (Test-Path $un) { $null = Setup $un "/S" }
if ($failed) { exit 1 }
