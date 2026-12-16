# SpotLootWin - PC scan.
# Lists the games the launchers on this PC already know about, without signing in to anything.
# It only READS launcher files and registry entries, sends nothing anywhere, and writes one file:
# pc-library.json, next to this script. The Radar app picks that file up (or you import it in the Play tab).
#
# Stores read: Steam, Epic Games, GOG, Ubisoft Connect, EA, Amazon Games, Rockstar, Battle.net, Riot Games,
# itch.io, Legacy Games, Heroic, Xbox / Microsoft Store, plus games installed on their own that Windows has
# recognised as games ("This PC").
# A store that is missing or unreadable is reported as such and never stops the others.
param(
  [string]$Out = "",
  [string]$SteamPath = "",          # override for testing; normally found in the registry
  [string]$EpicManifests = "",      # override for testing
  [switch]$Quiet
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Out) { $Out = Join-Path $root "pc-library.json" }
$onWindows = ($env:OS -eq "Windows_NT")
$games = New-Object System.Collections.ArrayList
$launch = [ordered]@{}            # id -> game file, kept in a separate local-only file for the local launcher
$stores = [ordered]@{}

function NormTitle($t) { return ("$t".ToLower() -replace '[^a-z0-9]', '') }
function ShortHash($t) {
  $md5 = [Security.Cryptography.MD5]::Create()
  return (([BitConverter]::ToString($md5.ComputeHash([Text.Encoding]::UTF8.GetBytes("$t".ToLower()))) -replace '-', '').Substring(0, 12).ToLower())
}
function Say($t) { if (-not $Quiet) { Write-Host $t } }
function RegValue($path, $name) {
  try { return (Get-ItemProperty -Path $path -Name $name -ErrorAction Stop).$name } catch { return $null }
}
function VdfValue($text, $key) {
  $m = [regex]::Match($text, '"' + [regex]::Escape($key) + '"\s+"((?:[^"\\]|\\.)*)"', 'IgnoreCase')
  if ($m.Success) { return ($m.Groups[1].Value -replace '\\\\', '\') } else { return $null }
}
function AddGame($store, $id, $title, $link, $extra) {
  if (-not $title) { return }
  $g = [ordered]@{ t = [string]$title; s = $store; id = [string]$id; link = [string]$link; installed = $true }
  if ($extra) { foreach ($k in $extra.Keys) { if ($null -ne $extra[$k] -and "$($extra[$k])" -ne "") { $g[$k] = $extra[$k] } } }
  [void]$games.Add($g)
}
function Scan($store, [scriptblock]$body) {
  $before = $games.Count
  try {
    $found = & $body
    if ($found -eq $false) { $stores[$store] = [ordered]@{ ok = $false; found = $false; n = 0 }; Say ("  {0,-22} not installed on this PC" -f $store) }
    else { $n = $games.Count - $before; $stores[$store] = [ordered]@{ ok = $true; found = $true; n = $n }; Say ("  {0,-22} {1} games" -f $store, $n) }
  } catch {
    while ($games.Count -gt $before) { $games.RemoveAt($games.Count - 1) }
    $stores[$store] = [ordered]@{ ok = $false; found = $true; n = 0; error = "$($_.Exception.Message)".Substring(0, [Math]::Min(160, "$($_.Exception.Message)".Length)) }
    Say ("  {0,-22} could not be read: {1}" -f $store, $_.Exception.Message)
  }
}

Say "SpotLootWin - scanning this PC (read-only, nothing is sent anywhere)"

# ---------- Steam: library folders, then one small manifest file per installed game ----------
Scan "Steam" {
  $steam = $SteamPath
  if (-not $steam -and $onWindows) {
    $steam = RegValue "HKCU:\Software\Valve\Steam" "SteamPath"
    if (-not $steam) { $steam = RegValue "HKLM:\SOFTWARE\WOW6432Node\Valve\Steam" "InstallPath" }
  }
  if (-not $steam -or -not (Test-Path -LiteralPath $steam)) { return $false }
  $libs = New-Object System.Collections.ArrayList
  [void]$libs.Add($steam)
  $lf = Join-Path $steam "steamapps/libraryfolders.vdf"
  if (Test-Path -LiteralPath $lf) {
    $text = [IO.File]::ReadAllText($lf)
    foreach ($m in [regex]::Matches($text, '"path"\s+"((?:[^"\\]|\\.)*)"', 'IgnoreCase')) {
      $p = $m.Groups[1].Value -replace '\\\\', '\'
      if ($p -and -not ($libs -contains $p)) { [void]$libs.Add($p) }
    }
  }
  $seen = @{}
  foreach ($lib in $libs) {
    $apps = Join-Path $lib "steamapps"
    if (-not (Test-Path -LiteralPath $apps)) { continue }                       # -LiteralPath: a library folder like "D:\Games [SSD]" has brackets
    foreach ($f in Get-ChildItem -LiteralPath $apps -Filter "appmanifest_*.acf" -File -ErrorAction SilentlyContinue) {
      try {
        $t = [IO.File]::ReadAllText($f.FullName)
        $id = VdfValue $t "appid"; $name = VdfValue $t "name"
        if (-not $id -or -not $name -or $seen[$id]) { continue }
        if ($name -match '^(Steamworks Common Redistributables|Steam Linux Runtime|Proton\b|Steam Controller Configs)') { continue }
        $seen[$id] = $true
        $lp = VdfValue $t "LastPlayed"; $size = VdfValue $t "SizeOnDisk"
        AddGame "Steam" $id $name ("steam://rungameid/" + $id) @{ steam = $id; lp = $(if ($lp -and $lp -ne "0") { [int64]$lp * 1000 } else { $null }); gb = $(if ($size) { [Math]::Round([double]$size / 1GB, 1) } else { $null }) }
      } catch { }
    }
  }
  return $true
}

# ---------- Epic Games: one .item file per installed game ----------
Scan "Epic Games" {
  $dir = $EpicManifests
  if (-not $dir -and $onWindows) { $dir = Join-Path $env:ProgramData "Epic\EpicGamesLauncher\Data\Manifests" }
  if (-not $dir -or -not (Test-Path $dir)) { return $false }
  foreach ($f in Get-ChildItem -Path $dir -Filter "*.item" -File -ErrorAction SilentlyContinue) {
    try {
      $j = [IO.File]::ReadAllText($f.FullName) | ConvertFrom-Json
      if (-not $j.DisplayName -or -not $j.AppName) { continue }
      if ($j.MainGameAppName -and $j.MainGameAppName -ne $j.AppName) { continue }          # add-on content, not a game
      if ($j.AppCategories -and -not ($j.AppCategories -contains "games")) { continue }      # engines, tools
      $link = "com.epicgames.launcher://apps/"
      if ($j.CatalogNamespace -and $j.CatalogItemId) { $link += [uri]::EscapeDataString("$($j.CatalogNamespace):$($j.CatalogItemId):$($j.AppName)") } else { $link += [uri]::EscapeDataString($j.AppName) }
      AddGame "Epic Games" $j.AppName $j.DisplayName ($link + "?action=launch&silent=true") @{ gb = $(if ($j.InstallSize) { [Math]::Round([double]$j.InstallSize / 1GB, 1) } else { $null }) }
    } catch { }
  }
  return $true
}

if ($onWindows) {
  # ---------- GOG: installed games are listed in the registry ----------
  Scan "GOG" {
    $keys = @("HKLM:\SOFTWARE\WOW6432Node\GOG.com\Games", "HKLM:\SOFTWARE\GOG.com\Games") | Where-Object { Test-Path $_ }
    if (-not $keys) { return $false }
    $seen = @{}
    foreach ($k in $keys) {
      foreach ($sub in Get-ChildItem -Path $k -ErrorAction SilentlyContinue) {
        $p = Get-ItemProperty -Path $sub.PSPath -ErrorAction SilentlyContinue
        if (-not $p -or -not $p.gameName -or -not $p.gameID -or $seen[$p.gameID]) { continue }
        if ($p.dependsOn) { continue }                                                        # add-on content
        $seen[$p.gameID] = $true
        AddGame "GOG" $p.gameID $p.gameName ("goggalaxy://openGameView/" + $p.gameID) $null
      }
    }
    return $true
  }

  # ---------- Ubisoft Connect ----------
  Scan "Ubisoft" {
    $k = "HKLM:\SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs"
    if (-not (Test-Path $k)) { return $false }
    foreach ($sub in Get-ChildItem -Path $k -ErrorAction SilentlyContinue) {
      $dir = RegValue $sub.PSPath "InstallDir"
      if (-not $dir) { continue }
      $name = Split-Path -Leaf ($dir.TrimEnd('\', '/'))
      AddGame "Ubisoft" $sub.PSChildName $name ("uplay://launch/" + $sub.PSChildName + "/0") $null
    }
    return $true
  }

  # ---------- EA app (still registers games under the old Origin key) ----------
  Scan "EA" {
    $k = "HKLM:\SOFTWARE\WOW6432Node\Origin Games"
    if (-not (Test-Path $k)) { return $false }
    foreach ($sub in Get-ChildItem -Path $k -ErrorAction SilentlyContinue) {
      $name = RegValue $sub.PSPath "DisplayName"
      if (-not $name) { continue }
      AddGame "EA" $sub.PSChildName $name ("origin2://game/launch?offerIds=" + [uri]::EscapeDataString($sub.PSChildName)) $null
    }
    return $true
  }

  # ---------- Amazon Games (Prime Gaming): each installed game registers an uninstall entry ----------
  Scan "Amazon Games" {
    $roots = @("HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall", "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall")
    $launcher = (Test-Path (Join-Path $env:LOCALAPPDATA "Amazon Games")); $seen = @{}
    foreach ($r in $roots) {
      if (-not (Test-Path $r)) { continue }
      foreach ($sub in Get-ChildItem -Path $r -ErrorAction SilentlyContinue) {
        $p = Get-ItemProperty -Path $sub.PSPath -ErrorAction SilentlyContinue
        if (-not $p -or -not $p.DisplayName) { continue }
        $un = "$($p.UninstallString)"
        if ($p.DisplayName -eq "Amazon Games") { $launcher = $true; continue }
        if ($sub.PSChildName -notlike "AmazonGames/*" -and $un -notmatch "Amazon Game Remover") { continue }
        if ($seen[$p.DisplayName]) { continue }
        $seen[$p.DisplayName] = $true
        $m = [regex]::Match($un, '-p\s+"?([0-9A-Za-z\-\.]+)"?')
        $link = ""; $id = $p.DisplayName
        if ($m.Success) { $id = $m.Groups[1].Value; $link = "amazon-games://play/" + $id }
        AddGame "Amazon Games" $id $p.DisplayName $link $null
      }
    }
    if (-not $launcher -and $seen.Count -eq 0) { return $false }
    return $true
  }

  # ---------- Rockstar Games Launcher ----------
  Scan "Rockstar" {
    $k = "HKLM:\SOFTWARE\WOW6432Node\Rockstar Games"
    if (-not (Test-Path $k)) { return $false }
    foreach ($sub in Get-ChildItem -Path $k -ErrorAction SilentlyContinue) {
      if ($sub.PSChildName -match '^(Launcher|Rockstar Games Social Club|Rockstar Games Launcher)$') { continue }
      $dir = RegValue $sub.PSPath "InstallFolder"
      if (-not $dir -or -not (Test-Path $dir)) { continue }
      AddGame "Rockstar" $sub.PSChildName $sub.PSChildName "" $null
    }
    return $true
  }

  # ---------- Battle.net: games appear as uninstall entries that call the Battle.net uninstaller ----------
  Scan "Battle.net" {
    $roots = @("HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall", "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall")
    $launcher = $false; $seen = @{}
    foreach ($r in $roots) {
      if (-not (Test-Path $r)) { continue }
      foreach ($sub in Get-ChildItem -Path $r -ErrorAction SilentlyContinue) {
        $p = Get-ItemProperty -Path $sub.PSPath -ErrorAction SilentlyContinue
        if (-not $p -or -not $p.DisplayName) { continue }
        if ($p.DisplayName -eq "Battle.net") { $launcher = $true; continue }
        if ("$($p.UninstallString)" -notmatch 'Battle\.net.*--uid=') { continue }
        if ($seen[$p.DisplayName]) { continue }
        $seen[$p.DisplayName] = $true
        AddGame "Battle.net" $p.DisplayName $p.DisplayName "battlenet://" $null
      }
    }
    if (-not $launcher -and $seen.Count -eq 0) { return $false }
    return $true
  }

  # ---------- Riot Games (League of Legends, Valorant and others) ----------
  Scan "Riot Games" {
    $dir = Join-Path $env:ProgramData "Riot Games\Metadata"
    if (-not (Test-Path $dir)) { return $false }
    $names = @{ "league_of_legends" = "League of Legends"; "valorant" = "VALORANT"; "bacon" = "Legends of Runeterra"; "lion" = "2XKO" }
    foreach ($sub in Get-ChildItem -Path $dir -Directory -ErrorAction SilentlyContinue) {
      $m = [regex]::Match($sub.Name, '^([a-z0-9_]+)\.live$')
      if (-not $m.Success -or $m.Groups[1].Value -eq "riot_client") { continue }
      $code = $m.Groups[1].Value
      $title = $(if ($names.ContainsKey($code)) { $names[$code] } else { (Get-Culture).TextInfo.ToTitleCase(($code -replace '_', ' ')) })
      AddGame "Riot Games" $code $title "" $null
    }
    return $true
  }

  # ---------- itch.io app: one folder per installed game in its default library ----------
  Scan "itch.io" {
    $dir = Join-Path $env:APPDATA "itch\apps"
    if (-not (Test-Path (Join-Path $env:APPDATA "itch"))) { return $false }
    if (Test-Path $dir) {
      foreach ($sub in Get-ChildItem -Path $dir -Directory -ErrorAction SilentlyContinue) {
        if ($sub.Name -match '^(downloads|\.)') { continue }
        AddGame "itch.io" $sub.Name ((Get-Culture).TextInfo.ToTitleCase(($sub.Name -replace '[-_]', ' '))) "" $null
      }
    }
    return $true
  }

  # ---------- Legacy Games launcher (another store Prime Gaming hands out codes for) ----------
  Scan "Legacy Games" {
    $keys = @("HKCU:\Software\Legacy Games", "HKLM:\SOFTWARE\WOW6432Node\Legacy Games", "HKLM:\SOFTWARE\Legacy Games") | Where-Object { Test-Path $_ }
    if (-not $keys) { return $false }
    $seen = @{}
    foreach ($k in $keys) {
      foreach ($sub in Get-ChildItem -Path $k -ErrorAction SilentlyContinue) {
        $name = RegValue $sub.PSPath "ProductName"
        if (-not $name) { $name = $sub.PSChildName }
        if ($seen[$name]) { continue }
        $seen[$name] = $true
        AddGame "Legacy Games" $sub.PSChildName $name "" $null
      }
    }
    return $true
  }

  # ---------- Xbox app / Microsoft Store games (names only; these start from the Xbox app) ----------
  Scan "Xbox" {
    if (-not (Get-Command Get-AppxPackage -ErrorAction SilentlyContinue)) { return $false }
    $any = $false
    foreach ($pkg in Get-AppxPackage -ErrorAction SilentlyContinue) {
      if (-not $pkg.InstallLocation -or $pkg.IsFramework) { continue }
      $cfg = Join-Path $pkg.InstallLocation "MicrosoftGame.config"
      if (-not (Test-Path $cfg)) { continue }
      $any = $true
      $name = $null
      try { $m = [regex]::Match([IO.File]::ReadAllText($cfg), 'DefaultDisplayName="([^"]+)"'); if ($m.Success) { $name = $m.Groups[1].Value } } catch { }
      if (-not $name -or $name -like "ms-resource:*") { $name = ($pkg.Name -replace '^[^.]+\.', '') -creplace '([a-z])([A-Z])', '$1 $2' }
      AddGame "Xbox" $pkg.PackageFamilyName $name "" $null
    }
    if (-not $any) { return $false }
    return $true
  }
}

if ($onWindows) {
  # ---------- Heroic Games Launcher: Epic, GOG and Amazon games installed through Heroic ----------
  Scan "Heroic" {
    $f = Join-Path $env:APPDATA "heroic\legendaryConfig\legendary\installed.json"
    if (-not (Test-Path (Join-Path $env:APPDATA "heroic"))) { return $false }
    if (Test-Path $f) {
      $j = [IO.File]::ReadAllText($f) | ConvertFrom-Json
      foreach ($p in $j.PSObject.Properties) {
        $g = $p.Value
        if (-not $g.title -or $g.is_dlc) { continue }
        AddGame "Heroic" $p.Name $g.title ("heroic://launch/legendary/" + [uri]::EscapeDataString($p.Name)) $null
      }
    }
    # GOG and Amazon installs list only ids; the titles are in Heroic's library caches (store_cache\gog_library.json "games", nile_library.json "library")
    $titles = @{}
    foreach ($c in @(@("gog_library.json", "games"), @("nile_library.json", "library"))) {
      $cf = Join-Path $env:APPDATA ("heroic\store_cache\" + $c[0])
      if (-not (Test-Path -LiteralPath $cf)) { continue }
      try { $cj = [IO.File]::ReadAllText($cf) | ConvertFrom-Json; $list = $cj.($c[1]); if ($list -and $list.value) { $list = $list.value }
        foreach ($g in @($list)) { if ($g.app_name -and $g.title) { $titles[[string]$g.app_name] = [string]$g.title } } } catch { }
    }
    $gogF = Join-Path $env:APPDATA "heroic\gog_store\installed.json"
    if (Test-Path -LiteralPath $gogF) {
      try { foreach ($g in @(([IO.File]::ReadAllText($gogF) | ConvertFrom-Json).installed)) { $id = [string]$g.appName
          if ($id -and $titles[$id] -and -not $g.is_dlc) { AddGame "Heroic" $id $titles[$id] ("heroic://launch/gog/" + [uri]::EscapeDataString($id)) $null } } } catch { }
    }
    $nileF = Join-Path $env:APPDATA "heroic\nile_config\nile\installed.json"
    if (Test-Path -LiteralPath $nileF) {
      try { foreach ($g in @([IO.File]::ReadAllText($nileF) | ConvertFrom-Json)) { $id = [string]$g.id
          if ($id -and $titles[$id]) { AddGame "Heroic" $id $titles[$id] ("heroic://launch/nile/" + [uri]::EscapeDataString($id)) $null } } } catch { }
    }
    return $true
  }

  # ---------- Games installed on their own (no launcher) ----------
  # Windows keeps a list of programs it has recognised as games once they have been run. Titles found above are skipped.
  Scan "This PC" {
    $k = "HKCU:\System\GameConfigStore\Children"
    if (-not (Test-Path $k)) { return $false }
    $have = @{}
    foreach ($g in $games) { $have[(NormTitle $g.t)] = $true }
    $skipExe = '^(steam|steamwebhelper|steamservice|epicgameslauncher|epicwebhelper|galaxyclient|gog galaxy|upc|ubisoftconnect|uplaywebcore|eadesktop|ealauncher|origin|battle\.net|agent|riotclientservices|riotclientux|amazon games|heroic|playnite\.desktopapp|launcher|rockstarservice|socialclubhelper|chrome|msedge|firefox|explorer|code|discord|obs64|vlc)$'
    $generic = '^(unreal|ue4|ue5|unity|unitycrashhandler|bootstrap|game|launcher|setup|installer|application|electron|java|javaw)'
    $deadFolders = '^(binaries|win64|win32|x64|x86|bin|bin64|game|shipping|retail|release)$'
    foreach ($sub in Get-ChildItem -Path $k -ErrorAction SilentlyContinue) {
      $exe = RegValue $sub.PSPath "MatchedExeFullPath"
      if (-not $exe -or -not (Test-Path -LiteralPath $exe -PathType Leaf)) { continue }
      if ($exe.ToLower().StartsWith("$env:WINDIR".ToLower())) { continue }
      $base = [IO.Path]::GetFileNameWithoutExtension($exe)
      if ($base -match $skipExe) { continue }
      $title = $null
      try {
        $vi = (Get-Item -LiteralPath $exe).VersionInfo
        if ($vi.ProductName -and $vi.ProductName.Trim().Length -gt 1) { $title = $vi.ProductName.Trim() }
        elseif ($vi.FileDescription -and $vi.FileDescription.Trim().Length -gt 1) { $title = $vi.FileDescription.Trim() }
      } catch { }
      if (-not $title -or ((NormTitle $title) -match $generic)) {
        $dir = Split-Path -Parent $exe
        while ($dir -and ((Split-Path -Leaf $dir) -match $deadFolders)) { $dir = Split-Path -Parent $dir }
        if ($dir) { $title = Split-Path -Leaf $dir } else { $title = $base }
      }
      $n = NormTitle $title
      if (-not $n -or $have[$n]) { continue }
      $have[$n] = $true
      $id = "x" + (ShortHash $exe)
      AddGame "This PC" $id $title "" @{ local = $true }
      $launch[$id] = $exe
    }
    return $true
  }
}

# Other library tools present on this PC (names only), so the app can offer an import from them later.
$tools = New-Object System.Collections.ArrayList
if ($onWindows) {
  $checks = [ordered]@{
    "GOG Galaxy"  = (Join-Path $env:ProgramData "GOG.com\Galaxy\storage\galaxy-2.0.db")
    "Playnite"    = (Join-Path $env:APPDATA "Playnite")
    "Heroic"      = (Join-Path $env:APPDATA "heroic")
    "Humble App"  = (Join-Path $env:APPDATA "Humble App")
  }
  foreach ($n in $checks.Keys) { try { if (Test-Path $checks[$n]) { [void]$tools.Add($n) } } catch { } }
  if ($tools.Count) { Say ("  Also found: " + ($tools -join ", ")) }
}

$result = [ordered]@{
  app = "free-games-radar-scan"; v = 1
  at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  stores = $stores
  tools = @($tools)
  games = @($games)
}
$json = $result | ConvertTo-Json -Depth 6 -Compress
[IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding $false))
# Where each stand-alone game's file is, for the local launcher only. This file stays on this PC: the app never
# reads it and "Try it on this PC" refuses to serve it.
[IO.File]::WriteAllText((Join-Path (Split-Path -Parent $Out) "pc-launch.json"), ($launch | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding $false))
Say ""
Say ("Done: {0} games written to {1}" -f $games.Count, $Out)
Say "Open the Radar's Play tab to see them. Nothing left this computer."
