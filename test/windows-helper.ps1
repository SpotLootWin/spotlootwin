# Runs on a real Windows machine on GitHub (the "windows" job in .github/workflows/test.yml).
# Checks the PC helper and the one-time update set-up, which cannot be run anywhere else.
$ErrorActionPreference = "Stop"
$fail = 0
function Check($ok, $what) { if ($ok) { Write-Host "ok   $what" } else { Write-Host "FAIL $what"; $script:fail++ } }
$repo = Split-Path -Parent $PSScriptRoot

# 1. Every PowerShell file parses.
foreach ($f in Get-ChildItem -Path $repo -Filter *.ps1 -Recurse | Where-Object { $_.FullName -notmatch 'node_modules' }) {
  $errs = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$null, [ref]$errs)
  Check (-not $errs -or $errs.Count -eq 0) ("parses: " + $f.Name + $(if ($errs) { " - " + ($errs | Select-Object -First 1).Message } else { "" }))
}

# the checkout follows origin/main, like a folder set up on a user's PC
$ErrorActionPreference = "Continue"; & git -C $repo branch --set-upstream-to=origin/main | Out-Null; $ErrorActionPreference = "Stop"

# 2. The helper starts, serves the page, and answers the update route (this checkout is a Git folder).
$job = Start-Job -ScriptBlock { param($p) & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $p "serve.ps1") } -ArgumentList $repo
$up = $false
for ($i = 0; $i -lt 60 -and -not $up; $i++) { Start-Sleep -Milliseconds 500; try { $s = Invoke-RestMethod "http://localhost:8765/session.json"; $up = $true } catch { } }
Check $up "helper answers on port 8765"
if ($up) {
  Check ($s.update -eq $true -and $s.token) "session.json says updates are supported"
  $page = Invoke-WebRequest -UseBasicParsing "http://localhost:8765/"
  Check ($page.StatusCode -eq 200 -and $page.Content -match "SpotLootWin") "serves the page"
  $u = Invoke-RestMethod "http://localhost:8765/update"
  Check ($u.git -eq $true -and $u.linked -eq $true) "update route: Git found, folder linked"
  $denied = $false; try { Invoke-WebRequest -UseBasicParsing -Method Post "http://localhost:8765/updatenow" | Out-Null } catch { $denied = $true }
  Check $denied "update now without the page's token is refused"
  Invoke-WebRequest -UseBasicParsing -Method Post -Headers @{ "X-FGR-Token" = $s.token } "http://localhost:8765/updatenow" | Out-Null
  $done = $false
  for ($i = 0; $i -lt 60 -and -not $done; $i++) { Start-Sleep -Milliseconds 500; $u = Invoke-RestMethod "http://localhost:8765/update"; $done = (-not $u.running) -and $u.at -gt 0 }
  Check $done ("an update check runs and finishes (ok=" + $u.ok + " " + $u.msg + ")")
  $denied = $false; try { Invoke-WebRequest -UseBasicParsing -Method Post "http://localhost:8765/setupupdates" | Out-Null } catch { $denied = $true }
  Check $denied "set-up window cannot be opened without the page's token"
  # The Update button: refused without the page's token; with it, the fresh-sweep request starts and ends in a clear state.
  $denied = $false; try { Invoke-WebRequest -UseBasicParsing -Method Post "http://localhost:8765/sweepnow" | Out-Null } catch { $denied = $true }
  Check $denied "fresh sweep without the page's token is refused"
  $u = Invoke-RestMethod -Method Post -Headers @{ "X-FGR-Token" = $s.token } "http://localhost:8765/sweepnow"
  Check ($u.sweep -eq "asking") "fresh sweep starts"
  for ($i = 0; $i -lt 60 -and $u.sweep -eq "asking"; $i++) { Start-Sleep -Milliseconds 500; $u = Invoke-RestMethod "http://localhost:8765/update" }
  # On this test machine there is no stored GitHub sign-in, so it must stop and say why (on a user's PC it waits for GitHub).
  Check ($u.sweep -eq "failed" -and $u.sweepMsg -match "sign-in|GitHub") ("without a sign-in it stops with a reason: " + $u.sweep + " / " + $u.sweepMsg)
  Check (-not ($u.sweepMsg -match "gh[pousr]_|password=")) "the reason never contains a sign-in"
  $hidden = $false; try { Invoke-WebRequest -UseBasicParsing "http://localhost:8765/serve.ps1" | Out-Null } catch { $hidden = $true }
  Check $hidden "the helper's own scripts are not served"
  $hidden = $false; try { Invoke-WebRequest -UseBasicParsing "http://localhost:8765/.git/config" | Out-Null } catch { $hidden = $true }
  Check $hidden "the Git folder is not served"
  $hidden = $false; try { Invoke-WebRequest -UseBasicParsing "http://localhost:8765/icons%5C..%5C.git%5Cconfig" | Out-Null } catch { $hidden = $true }
  Check $hidden "the Git folder is not served through backslashes either"
}
Stop-Job $job -ErrorAction SilentlyContinue; Remove-Job $job -Force -ErrorAction SilentlyContinue

# 2b. The PC scan reads Epic, GOG and Amazon games installed through Heroic (a stand-in Heroic folder)
$fake = Join-Path $env:RUNNER_TEMP "fake-appdata"
foreach ($d in "heroic\legendaryConfig\legendary", "heroic\gog_store", "heroic\store_cache", "heroic\nile_config\nile") { New-Item -ItemType Directory -Force -Path (Join-Path $fake $d) | Out-Null }
Set-Content -Path (Join-Path $fake "heroic\legendaryConfig\legendary\installed.json") -Value '{"Fig":{"title":"Epic Via Heroic","is_dlc":false}}'
Set-Content -Path (Join-Path $fake "heroic\gog_store\installed.json") -Value '{"installed":[{"appName":"1207658924","platform":"windows"}]}'
Set-Content -Path (Join-Path $fake "heroic\store_cache\gog_library.json") -Value '{"games":[{"app_name":"1207658924","title":"GOG Via Heroic"}]}'
Set-Content -Path (Join-Path $fake "heroic\store_cache\nile_library.json") -Value '{"library":[{"app_name":"amzn1.adg.product.x","title":"Amazon Via Heroic"}]}'
Set-Content -Path (Join-Path $fake "heroic\nile_config\nile\installed.json") -Value '[{"id":"amzn1.adg.product.x","path":"C:\\Games\\x"}]'
$scanOut = Join-Path $env:RUNNER_TEMP "scan-out\pc-library.json"; New-Item -ItemType Directory -Force -Path (Split-Path $scanOut) | Out-Null
$oldApp = $env:APPDATA; $env:APPDATA = $fake
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repo "scan-pc.ps1") -Out $scanOut -Quiet
$env:APPDATA = $oldApp
$scan = Get-Content $scanOut -Raw | ConvertFrom-Json
$hero = @($scan.games | Where-Object { $_.s -eq "Heroic" } | ForEach-Object { $_.t })
Check (($hero -contains "Epic Via Heroic") -and ($hero -contains "GOG Via Heroic") -and ($hero -contains "Amazon Via Heroic")) ("scan finds Epic, GOG and Amazon games installed through Heroic: " + ($hero -join ", "))

# 3. "Set up automatic updates" turns a plain copy of the folder (as from a ZIP download) into a linked one,
#    keeps a file the user made, and leaves nothing changed.
$copy = Join-Path $env:RUNNER_TEMP "SpotLootWin copy"
New-Item -ItemType Directory -Force -Path $copy | Out-Null
Get-ChildItem -Path $repo -Force | Where-Object { $_.Name -ne ".git" -and $_.Name -ne "node_modules" } | Copy-Item -Destination $copy -Recurse -Force
Set-Content -Path (Join-Path $copy "pc-library.json") -Value '{"mine":true}'
Set-Content -Path (Join-Path $copy "index.html") -Value 'old version'
$url = $env:TEST_REPO_URL
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $copy "setup-updates.ps1") -Repo $url
Check ($LASTEXITCODE -eq 0) "set-up finishes"
Check (Test-Path (Join-Path $copy ".git")) "set-up links the folder"
Check ((Get-Content (Join-Path $copy "pc-library.json") -Raw) -match "mine") "set-up keeps the user's own files"
# Compare with origin/main itself, not the app's name, so a pull request that renames the app still checks this.
$got = (Get-Content (Join-Path $copy "index.html") -Raw).Trim()
& git -C $copy diff --quiet origin/main -- index.html; $same = ($LASTEXITCODE -eq 0)
Check ($got -ne "old version" -and $same) "set-up brings program files to the GitHub version"
$st = & git -C $copy status --porcelain --untracked-files=no
Check (-not $st) "nothing left changed after set-up"
$up = & git -C $copy rev-parse --abbrev-ref "@{u}"
Check ($up -eq "origin/main") "the folder follows origin/main"

if ($fail) { Write-Host "$fail check(s) failed"; exit 1 } else { Write-Host "windows helper: all checks passed" }
