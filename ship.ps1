# Zeke ship: commit everything, push, open a PR into main and merge it (normal merge commit).
# The merge commit gets your note as its title + a bullet list of every commit going out,
# which is what Zeke posts to the updates channel.
# Usage (through ship.cmd):  ship "what changed"
param([string]$Note = '')

$ErrorActionPreference = 'Continue'
# plain ASCII output only: switching the console to UTF-8 makes the classic cmd window fall back
# to its old raster font
$started = Get-Date

function Line([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color }
function Step([int]$n, [string]$text) { Write-Host ''; Write-Host "  $n " -NoNewline -ForegroundColor Black -BackgroundColor Cyan; Write-Host " $text" -ForegroundColor Cyan }
function Ok([string]$text) { Write-Host "    OK " -NoNewline -ForegroundColor Green; Write-Host $text }
function Info([string]$text) { Write-Host "    - " -NoNewline -ForegroundColor DarkGray; Write-Host $text -ForegroundColor Gray }
function Fail([string]$text, [string]$details = '') {
  Write-Host ''
  Write-Host "    FAILED  $text" -ForegroundColor Red
  if ($details.Trim()) { $details.Trim() -split "`r?`n" | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkRed } }
  Write-Host ''
  exit 1
}
# run a native command quietly; returns its output (stdout + stderr) as text
function Run([string]$exe, [string[]]$argv) {
  $out = & $exe @argv 2>&1 | ForEach-Object { "$_" } | Out-String
  return @{ ok = ($LASTEXITCODE -eq 0); out = $out.Trim() }
}

$branch = (Run git @('branch', '--show-current')).out
Write-Host ''
Write-Host '  ZEKE SHIP ' -NoNewline -ForegroundColor Black -BackgroundColor Yellow
Write-Host "  $branch -> main" -ForegroundColor Yellow
if ($Note) { Line "  `"$Note`"" 'White' }

if ($branch -ieq 'main') { Fail 'You are on main.' 'Switch to dev first: git switch dev' }

# 1. commit whatever changed (needs a note)
Step 1 'Commit'
$null = Run git @('-c', 'core.safecrlf=false', 'add', '.')
$staged = (Run git @('diff', '--cached', '--name-status')).out
if ($staged) {
  if (-not $Note) { Fail 'There are changes to commit, but no note.' 'Usage: ship "what changed"' }
  $files = @($staged -split "`r?`n" | Where-Object { $_ })
  foreach ($f in $files | Select-Object -First 12) {
    $parts = $f -split "`t"
    $mark = switch -Regex ($parts[0]) { '^A' { '+'; break } '^D' { '-'; break } '^R' { '>'; break } default { '~' } }
    $col = switch ($mark) { '+' { 'Green' } '-' { 'Red' } default { 'Yellow' } }
    Write-Host "      $mark " -NoNewline -ForegroundColor $col; Write-Host $parts[-1] -ForegroundColor Gray
  }
  if ($files.Count -gt 12) { Info "...and $($files.Count - 12) more" }
  $stat = (Run git @('diff', '--cached', '--shortstat')).out
  $c = Run git @('commit', '-q', '-m', $Note)
  if (-not $c.ok) { Fail 'Commit failed.' $c.out }
  $sha = (Run git @('rev-parse', '--short', 'HEAD')).out
  Ok "Committed $sha | $($stat.Trim())"
} else {
  Info 'Nothing new to commit'
}

# 2. push the branch
Step 2 'Push'
$p = Run git @('push', '-q', 'origin', $branch)
if (-not $p.ok) { Fail "Push to origin/$branch failed." $p.out }
Ok "Pushed to origin/$branch"

# 3. list every commit not on main yet, oldest first (merge commits skipped)
Step 3 'Release notes'
$null = Run git @('fetch', 'origin', 'main', '--quiet')
$title = if ($Note) { $Note } else { 'Zeke update' }
$log = (Run git @('log', 'origin/main..HEAD', '--no-merges', '--reverse', '--pretty=format:- %s')).out
if (-not $log) { Fail "Nothing to ship: $branch has no commits that are not on main." }
$notesFile = Join-Path $env:TEMP 'zeke-ship-notes.txt'
[IO.File]::WriteAllText($notesFile, $log + "`n", (New-Object Text.UTF8Encoding $false))
$commits = @($log -split "`r?`n" | Where-Object { $_ })
foreach ($l in $commits) { Write-Host '      * ' -NoNewline -ForegroundColor Magenta; Write-Host $l.Substring(2) }
Info "$($commits.Count) commit$(if ($commits.Count -ne 1) { 's' }) going out"

# 4. open the PR and merge it
Step 4 'Pull request'
$pr = Run gh @('pr', 'create', '--base', 'main', '--head', $branch, '--title', $title, '--body-file', $notesFile)
$url = ([regex]::Match($pr.out, 'https://github\.com/\S+/pull/\d+')).Value
if ($pr.ok -and $url) { Ok "Opened $url" }
else {
  $existing = (Run gh @('pr', 'view', $branch, '--json', 'url', '--jq', '.url')).out
  if ($existing -match '^https://') { $url = $existing; Info "PR already open: $url" }
  else { Fail 'Could not open the pull request.' $pr.out }
}
# give GitHub a moment to register the PR
Start-Sleep -Milliseconds 3000

Step 5 'Merge'
$m = Run gh @('pr', 'merge', $url, '--merge', '--subject', $title, '--body-file', $notesFile)
if (-not $m.ok) { Fail 'Merge failed (the PR is still open).' "$($m.out)`n$url" }
Ok "Merged into main"

$secs = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)
Write-Host ''
Write-Host '  SHIPPED ' -NoNewline -ForegroundColor Black -BackgroundColor Green
Write-Host "  $title" -ForegroundColor Green
Line "    $url | ${secs}s" 'DarkGray'
Write-Host ''
