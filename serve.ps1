# Runs SpotLootWin on this PC at http://localhost:8765/ so you can try it before putting it online.
# Close the window to stop it. Nothing is installed and nothing leaves this folder.
$port = 8765
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$types = @{ ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript; charset=utf-8"; ".mjs" = "text/javascript; charset=utf-8";
  ".json" = "application/json; charset=utf-8"; ".webmanifest" = "application/manifest+json"; ".png" = "image/png"; ".woff2" = "font/woff2";
  ".xml" = "application/xml"; ".ics" = "text/calendar"; ".css" = "text/css"; ".svg" = "image/svg+xml"; ".md" = "text/plain; charset=utf-8" }
try { & (Join-Path $root "scan-pc.ps1") } catch { Write-Host "PC scan skipped: $($_.Exception.Message)" }
# Stand-alone games found by the scan can be started from the app's Play button. Only ids from the scan can be
# started, only by this page (a one-time token it reads from session.json), and only from this computer.
$launchMap = @{}
try { $lf = Join-Path $root "pc-launch.json"; if (Test-Path $lf) { $o = [IO.File]::ReadAllText($lf) | ConvertFrom-Json; foreach ($p in $o.PSObject.Properties) { $launchMap[$p.Name] = [string]$p.Value } } } catch { }
# Clips: SpotLootWin reads ONE folder, "SpotLootWin Clips", and nothing else on this PC. The folder is only made when the
# user presses "Create my clips folder" in the app. It sits inside this Windows user's own Videos folder, so each
# Windows user has their own. The app can list the videos in it, and open or show them. Nothing is uploaded.
$clipExt = @(".mp4", ".mkv", ".mov", ".webm", ".flv", ".m4v")
$clipMap = @{}
$clipBase = ""; try { $clipBase = [Environment]::GetFolderPath("MyVideos") } catch { }
if (-not $clipBase) { $clipBase = $env:USERPROFILE }
$clipDir = Join-Path $clipBase "SpotLootWin Clips"
function Get-Clips {
  $found = New-Object System.Collections.ArrayList
  $there = Test-Path -LiteralPath $clipDir -PathType Container
  if ($there) {
    try {
      $root = (Get-Item -LiteralPath $clipDir).FullName
      Get-ChildItem -LiteralPath $root -Recurse -File -Depth 2 -ErrorAction SilentlyContinue | Where-Object { $clipExt -contains $_.Extension.ToLower() } | ForEach-Object {
        $dir = ""; try { $dir = $_.DirectoryName.Substring($root.Length).Trim('\', '/') } catch { }
        [void]$found.Add(@{ p = $_.FullName; n = $_.Name; d = $dir; s = $_.Length; m = [int64]($_.LastWriteTimeUtc - [datetime]'1970-01-01').TotalMilliseconds })
      }
    } catch { }
  }
  $list = @($found | Sort-Object { $_.m } -Descending | Select-Object -First 400)
  $map = @{ dir = $clipDir }; $i = 0
  foreach ($c in $list) { $i++; $c.i = "c$i"; $map[$c.i] = $c.p }
  return @{ list = $list; map = $map; exists = $there }
}
# Automatic updates. When this folder was linked to GitHub with "Set up automatic updates.bat" (one sign-in, kept by
# Windows), the helper fetches the newest free-games list and program files: when it starts, then every 3 hours.
# Only "fast-forward" updates are taken: a file changed by hand is never overwritten; the app shows why instead.
# It never asks for a password: a background update that would need a sign-in simply fails and says so.
$upd = @{ git = $false; linked = $false; running = $false; at = 0; ok = $null; msg = ""; changed = $false; next = 0; sweep = ""; sweepMsg = ""; sweepAt = 0 }
$updProc = $null; $updOut = Join-Path $env:TEMP "spotlootwin-update.txt"
# Git installed a moment ago is often not on this window's PATH yet: look in its usual places too.
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { foreach ($d in @("$env:ProgramFiles\Git\cmd", "${env:ProgramFiles(x86)}\Git\cmd", "$env:LOCALAPPDATA\Programs\Git\cmd")) { if ($d -and (Test-Path -LiteralPath (Join-Path $d "git.exe"))) { $env:Path = "$d;$env:Path"; break } } }
try { $upd.git = [bool](Get-Command git -ErrorAction SilentlyContinue) } catch { }
$upd.linked = Test-Path -LiteralPath (Join-Path $root ".git")
function Start-Update {
  if (-not $upd.git -or -not $upd.linked -or $upd.running) { return }
  $env:GIT_TERMINAL_PROMPT = "0"; $env:GCM_INTERACTIVE = "never"
  $script:updBefore = ""; try { $script:updBefore = (& git -C $root rev-parse HEAD 2>$null) } catch { }
  try { $script:updProc = Start-Process -FilePath "git" -ArgumentList @("-C", ('"' + $root + '"'), "pull", "--ff-only", "--quiet") -NoNewWindow -PassThru -RedirectStandardError $updOut -RedirectStandardOutput ($updOut + ".out"); $null = $script:updProc.Handle; $upd.running = $true }   # holding the handle keeps the exit code readable
  catch { $upd.ok = $false; $upd.msg = $_.Exception.Message; $upd.at = [int64]((Get-Date).ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds }
}
function Check-Update {
  $nowMs = [int64]((Get-Date).ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds
  if ($upd.running -and $script:updProc -and $script:updProc.HasExited) {
    $upd.running = $false; $upd.at = $nowMs; $upd.ok = ($script:updProc.ExitCode -eq 0)
    $err = ""; try { $err = ([IO.File]::ReadAllText($updOut)).Trim() } catch { }
    $after = ""; try { $after = (& git -C $root rev-parse HEAD 2>$null) } catch { }
    if ($upd.ok -and $after -and $after -ne $script:updBefore) { $upd.changed = $true; Write-Host "SpotLootWin updated from GitHub" }
    $upd.msg = if ($upd.ok) { "" } elseif ($err -match "Authentication|could not read Username|403|401") { "GitHub needs you to sign in again: double-click 'Set up automatic updates'" } elseif ($err -match "Not possible to fast-forward|would be overwritten|diverged") { "A file in the SpotLootWin folder was changed by hand, so the update was not taken. Double-click 'Set up automatic updates' to reset the folder." } elseif ($err -match "Could not resolve host|unable to access") { "No internet connection to GitHub just now; trying again later" } else { ($err -split "`n")[0] }
    $upd.next = $nowMs + 3 * 3600 * 1000
  }
  if (-not $upd.running -and $nowMs -ge $upd.next) {
    $upd.next = $nowMs + 3 * 3600 * 1000; Start-Update
    if ((Feed-AgeHours) -gt 6 -and $nowMs - $upd.sweepAt -gt 3 * 3600 * 1000) { Start-Sweep }   # the list here is old: ask GitHub for a fresh sweep too
  }
}
# A fresh sweep: GitHub runs the free-games search on a schedule, but often only once a day. The Update button (and the
# helper, when the list on this PC is over 6 hours old) asks GitHub to run it now, waits for the new list, then fetches it.
# It uses the GitHub sign-in that "Set up automatic updates" left with Windows, only to start this project's own sweep.
# The sign-in is read into memory for that one request and is never written anywhere, shown, or sent anywhere but GitHub.
$sweepJob = $null
function Start-Sweep {
  if (-not $upd.git -or -not $upd.linked -or ($script:sweepJob -and $script:sweepJob.State -eq 'Running')) { return }
  $upd.sweep = "asking"; $upd.sweepMsg = ""; $upd.sweepAt = [int64]((Get-Date).ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds
  $script:sweepJob = Start-Job -ArgumentList $root -ScriptBlock {
    param($root)
    $env:GIT_TERMINAL_PROMPT = "0"; $env:GCM_INTERACTIVE = "never"
    $url = [string](& git -C $root remote get-url origin 2>$null)
    if ($url -notmatch 'github\.com[/:]([^/]+)/([^/]+?)(\.git)?$') { return @{ ok = $false; msg = "This folder is not linked to a GitHub project" } }
    $owner = $Matches[1]; $name = $Matches[2]
    $head = { ([string](& git -C $root ls-remote origin refs/heads/main 2>$null) -split "\s")[0] }
    $before = & $head
    $tok = ""
    try { $cred = "protocol=https`nhost=github.com`n`n" | & git credential fill 2>$null; $tok = (($cred | Where-Object { $_ -like 'password=*' } | Select-Object -First 1) -replace '^password=', '') } catch { }
    if (-not $tok) { return @{ ok = $false; msg = "GitHub sign-in not found: double-click 'Set up automatic updates' again" } }
    # Only someone who can change the project may start its sweep; everyone else's list still updates by itself every 3 hours
    try { $info = Invoke-RestMethod -Uri "https://api.github.com/repos/$owner/$name" -Headers @{ Authorization = "Bearer $tok"; Accept = "application/vnd.github+json"; "User-Agent" = "SpotLootWin" }
      if (-not ($info.permissions -and $info.permissions.push)) { $tok = $null; return @{ ok = $false; msg = "Only the project's maintainers can start a sweep; the list updates by itself every 3 hours" } } } catch { }
    try { Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$owner/$name/actions/workflows/feed.yml/dispatches" -Headers @{ Authorization = "Bearer $tok"; Accept = "application/vnd.github+json"; "User-Agent" = "SpotLootWin" } -ContentType "application/json" -Body '{"ref":"main"}' | Out-Null }
    catch { $code = ""; try { $code = [int]$_.Exception.Response.StatusCode } catch { }; return @{ ok = $false; msg = "GitHub did not start a sweep" + $(if ($code) { " (answer $code)" } else { "" }) } }
    finally { $tok = $null; $cred = $null }
    for ($i = 0; $i -lt 36; $i++) { Start-Sleep -Seconds 15; $now = & $head; if ($now -and $now -ne $before) { return @{ ok = $true; msg = "" } } }
    return @{ ok = $false; msg = "The sweep is taking longer than usual; the new list will come with the next update" }
  }
}
function Check-Sweep {
  if ($script:sweepJob -and $script:sweepJob.State -ne 'Running') {
    $r = $null; try { $r = Receive-Job $script:sweepJob -ErrorAction SilentlyContinue | Select-Object -Last 1 } catch { }
    Remove-Job $script:sweepJob -Force -ErrorAction SilentlyContinue; $script:sweepJob = $null
    if ($r -and $r.ok) { $upd.sweep = "fetching"; $upd.next = 0 } else { $upd.sweep = "failed"; $upd.sweepMsg = $(if ($r) { [string]$r.msg } else { "The sweep request stopped" }) }
  }
  if ($upd.sweep -eq "fetching" -and -not $upd.running -and $upd.at -ge $upd.sweepAt) { $upd.sweep = "done" }
}
function Feed-AgeHours {
  try { $txt = [IO.File]::ReadAllText((Join-Path $root "feed.json")); $m = [regex]::Match($txt.Substring(0, [Math]::Min(4000, $txt.Length)), '"updatedAt"\s*:\s*"([^"]+)"'); if ($m.Success) { return ((Get-Date).ToUniversalTime() - [datetime]::Parse($m.Groups[1].Value).ToUniversalTime()).TotalHours } } catch { }
  return 0
}
Check-Update

$token = [Guid]::NewGuid().ToString("N")
$listener = $null
foreach ($try in 8765, 8766, 8767, 8768) {                 # an earlier window may still hold the first port
  try { $l = New-Object System.Net.HttpListener; $l.Prefixes.Add("http://localhost:$try/"); $l.Start(); $listener = $l; $port = $try; break } catch { }
}
if (-not $listener) { Write-Host "Could not start: ports 8765-8768 are all in use. Close other SpotLootWin windows and try again."; exit 1 }
Write-Host "SpotLootWin is running at http://localhost:$port/  (close this window to stop it)"
if ($env:SPOTLOOTWIN_DESKTOP -ne "1") { Start-Process "http://localhost:$port/" }   # the Windows app shows the page in its own window
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  try {
    Check-Update; Check-Sweep
    $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
    if ($rel -eq '') { $rel = 'index.html' }
    $origin = $ctx.Request.Headers["Origin"]
    if ($rel -eq 'session.json') {
      if ($origin -and $origin -ne "http://localhost:$port") { $ctx.Response.StatusCode = 403 }
      else { $b = [Text.Encoding]::UTF8.GetBytes('{"token":"' + $token + '","launch":true,"rescan":true,"clips":2,"update":true}'); $ctx.Response.ContentType = "application/json"; $ctx.Response.Headers.Add("Cache-Control", "no-store"); $ctx.Response.ContentLength64 = $b.Length; $ctx.Response.OutputStream.Write($b, 0, $b.Length) }
      continue
    }
    if ($rel -eq 'setupupdates') {
      # The page's "Set up automatic updates" button: opens the set-up window (the same file the user can double-click).
      if (($origin -and $origin -ne "http://localhost:$port") -or $ctx.Request.HttpMethod -ne "POST" -or $ctx.Request.Headers["X-FGR-Token"] -ne $token) { $ctx.Response.StatusCode = 403; continue }
      $bat = Join-Path $root "Set up automatic updates.bat"
      if (Test-Path -LiteralPath $bat) { Start-Process -FilePath $bat -WorkingDirectory $root; $ctx.Response.StatusCode = 204 } else { $ctx.Response.StatusCode = 404 }
      continue
    }
    if ($rel -eq 'update' -or $rel -eq 'updatenow' -or $rel -eq 'sweepnow') {
      if (-not $upd.linked) { $upd.linked = Test-Path -LiteralPath (Join-Path $root ".git"); if ($upd.linked -and -not $upd.git) { try { $upd.git = [bool](Get-Command git -ErrorAction SilentlyContinue) } catch { } }; if ($upd.linked) { $upd.next = 0 } }   # set-up finished while the helper was running
      # The app's "Updates" row: is this folder linked to GitHub, when was it last updated, did it work. "updatenow" checks at once.
      if ($origin -and $origin -ne "http://localhost:$port") { $ctx.Response.StatusCode = 403; continue }
      if ($rel -ne 'update') {
        if ($ctx.Request.HttpMethod -ne "POST" -or $ctx.Request.Headers["X-FGR-Token"] -ne $token) { $ctx.Response.StatusCode = 403; continue }
        if ($rel -eq 'sweepnow') { Start-Sweep } else { $upd.next = 0; Check-Update }
      }
      $b = [Text.Encoding]::UTF8.GetBytes(($upd | ConvertTo-Json -Compress)); $ctx.Response.ContentType = "application/json"; $ctx.Response.Headers.Add("Cache-Control", "no-store"); $ctx.Response.ContentLength64 = $b.Length; $ctx.Response.OutputStream.Write($b, 0, $b.Length)
      continue
    }
    if ($rel -eq 'launch') {
      $id = $ctx.Request.QueryString["id"]
      if ($ctx.Request.HttpMethod -ne "POST" -or $ctx.Request.Headers["X-FGR-Token"] -ne $token -or ($origin -and $origin -ne "http://localhost:$port")) { $ctx.Response.StatusCode = 403 }
      elseif (-not $id -or -not $launchMap.ContainsKey($id) -or -not (Test-Path -LiteralPath $launchMap[$id] -PathType Leaf)) { $ctx.Response.StatusCode = 404 }
      else { Start-Process -FilePath $launchMap[$id] -WorkingDirectory (Split-Path -Parent $launchMap[$id]); Write-Host ("Started " + (Split-Path -Leaf $launchMap[$id])); $ctx.Response.StatusCode = 204 }
      continue
    }
    if ($rel -eq 'rescan') {
      # "Scan again" in the app: same rules as starting a game (this page only, this computer only, one-time token).
      if ($ctx.Request.HttpMethod -ne "POST" -or $ctx.Request.Headers["X-FGR-Token"] -ne $token -or ($origin -and $origin -ne "http://localhost:$port")) { $ctx.Response.StatusCode = 403 }
      else {
        try { & (Join-Path $root "scan-pc.ps1") | Out-Null } catch { Write-Host "PC scan failed: $($_.Exception.Message)" }
        $launchMap = @{}
        try { $lf = Join-Path $root "pc-launch.json"; if (Test-Path $lf) { $o = [IO.File]::ReadAllText($lf) | ConvertFrom-Json; foreach ($p in $o.PSObject.Properties) { $launchMap[$p.Name] = [string]$p.Value } } } catch { }
        Write-Host "PC scanned again"; $ctx.Response.StatusCode = 204
      }
      continue
    }
    if ($rel -eq 'clips' -or $rel -eq 'clip' -or $rel -eq 'clipsdir' -or $rel -eq 'clipmove') {
      # The Clips tab: list the videos in the SpotLootWin Clips folder, make that folder when asked, or open / show one clip. Same rules as starting a game.
      if ($ctx.Request.HttpMethod -ne "POST" -or $ctx.Request.Headers["X-FGR-Token"] -ne $token -or ($origin -and $origin -ne "http://localhost:$port")) { $ctx.Response.StatusCode = 403 }
      elseif ($rel -eq 'clip') {
        $id = $ctx.Request.QueryString["id"]
        if (-not $id -or -not $clipMap.ContainsKey($id) -or -not (Test-Path -LiteralPath $clipMap[$id])) { $ctx.Response.StatusCode = 404 }
        elseif ($id -eq "dir") { Start-Process -FilePath "explorer.exe" -ArgumentList ('"' + $clipMap[$id] + '"'); $ctx.Response.StatusCode = 204 }
        elseif ($ctx.Request.QueryString["do"] -eq "open") { Start-Process -FilePath $clipMap[$id]; $ctx.Response.StatusCode = 204 }
        else { Start-Process -FilePath "explorer.exe" -ArgumentList ('/select,"' + $clipMap[$id] + '"'); $ctx.Response.StatusCode = 204 }
      } elseif ($rel -eq 'clipmove') {
        # Put one clip into the folder named after its game, inside the SpotLootWin Clips folder. Never moves anything out of that folder.
        $id = $ctx.Request.QueryString["id"]; $game = [string]$ctx.Request.QueryString["game"]
        $game = ($game -replace '[\\/:*?"<>|\x00-\x1f]', ' ' -replace '\s+', ' ').Trim().TrimEnd('.')
        if ($game.Length -gt 80) { $game = $game.Substring(0, 80).Trim() }
        if (-not $id -or $id -eq "dir" -or -not $game -or -not $clipMap.ContainsKey($id) -or -not (Test-Path -LiteralPath $clipMap[$id] -PathType Leaf)) { $ctx.Response.StatusCode = 404 }
        else {
          try {
            $src = Get-Item -LiteralPath $clipMap[$id]; $root = (Get-Item -LiteralPath $clipDir).FullName
            $destDir = Join-Path $root $game; $dest = Join-Path $destDir $src.Name
            if (-not $src.FullName.StartsWith($root + [IO.Path]::DirectorySeparatorChar) -or (Test-Path -LiteralPath $dest)) { $ctx.Response.StatusCode = 409 }
            else { [void](New-Item -ItemType Directory -Force -Path $destDir); Move-Item -LiteralPath $src.FullName -Destination $dest -ErrorAction Stop; $clipMap[$id] = $dest; $ctx.Response.StatusCode = 204 }
          } catch { $ctx.Response.StatusCode = 409 }
        }
      } else {
        if ($rel -eq 'clipsdir') { try { [void](New-Item -ItemType Directory -Force -Path $clipDir) } catch { } }
        $res = Get-Clips
        $clipMap = $res.map
        $b = [Text.Encoding]::UTF8.GetBytes((@{ clips = @($res.list); dir = $clipDir; exists = [bool]$res.exists } | ConvertTo-Json -Depth 4 -Compress))
        $ctx.Response.ContentType = "application/json; charset=utf-8"; $ctx.Response.Headers.Add("Cache-Control", "no-store"); $ctx.Response.ContentLength64 = $b.Length; $ctx.Response.OutputStream.Write($b, 0, $b.Length)
      }
      continue
    }
    $rel = $rel -replace '\\', '/'                                              # "..%5C.git%5Cconfig" must meet the same checks as "../.git/config"
    if ($rel -match '(^|/)pc-launch\.json$' -or $rel -match '\.(ps1|bat)$' -or $rel -match '(^|/)\.git') { $ctx.Response.StatusCode = 404; continue }
    $file = [IO.Path]::GetFullPath((Join-Path $root $rel))
    $inside = $file.StartsWith($root.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)   # a sibling folder such as "SpotLootWin (2)" is not inside "SpotLootWin"
    $back = ($file.Substring([Math]::Min($file.Length, $root.TrimEnd('\').Length)) -replace '\\', '/')
    if ($back -match '(^|/)pc-launch\.json$' -or $back -match '\.(ps1|bat)$' -or $back -match '(^|/)\.git(/|$)') { $inside = $false }
    if ($inside -and (Test-Path -LiteralPath $file -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($file)
      $ext = [IO.Path]::GetExtension($file).ToLower()
      if ($types.ContainsKey($ext)) { $ctx.Response.ContentType = $types[$ext] } else { $ctx.Response.ContentType = "application/octet-stream" }
      $ctx.Response.Headers.Add("Cache-Control", "no-cache")
      $ctx.Response.ContentLength64 = $bytes.Length
      $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else { $ctx.Response.StatusCode = 404 }
  } catch { $ctx.Response.StatusCode = 500 } finally { $ctx.Response.Close() }
}
