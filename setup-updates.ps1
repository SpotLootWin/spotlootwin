# One-time set-up for automatic updates. Links this SpotLootWin folder to the project on GitHub, so the PC helper can
# fetch new free-games lists and new versions by itself. Run it by double-clicking "Set up automatic updates.bat".
#  - Needs Git for Windows. If it is missing, this window offers to install it with Windows' own installer (winget).
#  - The first time, GitHub opens a sign-in page in your browser. You sign in there yourself; Windows keeps the
#    sign-in in its own Credential Manager. This script never sees or stores a password.
#  - Files you made in this folder (your PC scan) are kept. Program files are set to the GitHub version.
param([string]$Repo = "")
# Where this copy lives on GitHub: project.json in the same folder.
if (-not $Repo) { try { $Repo = "https://github.com/" + ((Get-Content -Raw -LiteralPath (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "project.json") | ConvertFrom-Json).repo) + ".git" } catch { Write-Host "project.json is missing from the SpotLootWin folder"; exit 1 } }
$ErrorActionPreference = "Continue"   # git writes progress to the error stream; success is judged by its exit codes
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
function Say($t) { Write-Host ""; Write-Host $t }

function Find-Git { if (-not (Get-Command git -ErrorAction SilentlyContinue)) { foreach ($d in @("$env:ProgramFiles\Git\cmd", "${env:ProgramFiles(x86)}\Git\cmd", "$env:LOCALAPPDATA\Programs\Git\cmd")) { if ($d -and (Test-Path -LiteralPath (Join-Path $d "git.exe"))) { $env:Path = "$d;$env:Path"; break } } } }
Find-Git
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Say "Git for Windows is not installed. SpotLootWin uses it to fetch updates from GitHub."
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    $a = Read-Host "Install it now with Windows' own installer (winget)? Type Y and press Enter"
    if ($a -match '^[Yy]') {
      winget install --id Git.Git -e --source winget --accept-package-agreements --accept-source-agreements
      $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User"); Find-Git
    }
  }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Say "Please install Git for Windows from https://git-scm.com/download/win (the default choices are fine), then double-click this file again."
    Start-Process "https://git-scm.com/download/win"; exit 1
  }
}
Set-Location -LiteralPath $root
$env:GIT_TERMINAL_PROMPT = "1"
try {
  if (-not (Test-Path -LiteralPath (Join-Path $root ".git"))) {
    Say "Linking this folder to the SpotLootWin project on GitHub..."
    git init --quiet
    git remote add origin $Repo
  } else { git remote set-url origin $Repo }
  Say "Fetching the newest version. If a GitHub sign-in page opens in your browser, sign in there."
  git fetch --quiet origin main
  if ($LASTEXITCODE -ne 0) { throw "GitHub did not answer or the sign-in did not finish." }
  # Program files become exactly the GitHub version. Files GitHub does not have (your PC scan results) are not touched.
  git reset --quiet --hard origin/main
  git branch --quiet -M main
  git branch --quiet --set-upstream-to=origin/main main
  if ($LASTEXITCODE -ne 0) { throw "Could not finish linking the folder." }
  Say "Done. SpotLootWin will now update itself while 'Try it on this PC' is running (when it starts, then every 3 hours)."
  Say "Next: in Chrome open chrome://extensions and press the reload arrow on SpotLootWin Connector once. After that it reloads itself when a new version arrives."
} catch {
  Say ("Set-up did not finish: " + $_.Exception.Message)
  Say "Nothing in your SpotLootWin folder was lost. You can run this file again."
  exit 1
}
