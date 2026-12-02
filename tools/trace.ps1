<#
.SYNOPSIS
  Captures a DevTools performance trace of a page load using headless Edge.

.DESCRIPTION
  Loads the URL in a fresh headless Edge profile and records a trace for the given
  duration. Open the output in DevTools > Performance > "Load profile", or at
  https://trace.cafe. Run the dev server first (python tools/serve.py).

  By default every run uses a fresh browser profile (a cold-cache first visit). Pass -Warm to
  load the page once untraced first, so the trace shows a repeat visit with warm caches.

.EXAMPLE
  ./tools/trace.ps1 -Url http://localhost:4000/photography -Seconds 8
  ./tools/trace.ps1 -Url http://localhost:4000/photography -Warm
#>
param(
    [string]$Url = "http://localhost:4000/",
    [int]$Seconds = 8,
    [string]$Out,
    [switch]$Warm
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$traceDir = Join-Path $root "workdir\traces"
New-Item -ItemType Directory -Force $traceDir | Out-Null
if (-not $Out) {
    $slug = ($Url -replace '^https?://', '' -replace '[^A-Za-z0-9]+', '_').Trim('_')
    $suffix = if ($Warm) { "-warm" } else { "" }
    $Out = Join-Path $traceDir "$slug$suffix-$(Get-Date -Format yyyyMMdd-HHmmss).json"
}

$browser = @(
    "${env:ProgramFiles}\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles}\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw "No Chrome or Edge install found." }

$categories = @(
    "devtools.timeline", "disabled-by-default-devtools.timeline",
    "disabled-by-default-devtools.timeline.frame", "disabled-by-default-devtools.timeline.stack",
    "disabled-by-default-devtools.screenshot", "v8.execute", "blink.user_timing",
    "loading", "latencyInfo", "disabled-by-default-v8.cpu_profiler"
) -join ","

$profileDir = Join-Path ([IO.Path]::GetTempPath()) "jaday-trace-profile-$PID"
function Stop-TraceBrowser {
    Get-CimInstance Win32_Process -Filter "Name='$(Split-Path -Leaf $browser)'" |
        Where-Object { $_.CommandLine -like "*$profileDir*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 500
}

$common = @("--headless=new", "--user-data-dir=`"$profileDir`"", "--no-first-run", "--disable-extensions", "--no-proxy-server", "--window-size=1350,940")

if ($Warm) {
    # Visit once without tracing so HTTP and Cache API caches are populated.
    Start-Process -FilePath $browser -ArgumentList ($common + $Url) | Out-Null
    Start-Sleep -Seconds ([Math]::Max(6, $Seconds))
    Stop-TraceBrowser
}

Start-Process -FilePath $browser -ArgumentList ($common + @(
    "--trace-startup=$categories", "--trace-startup-file=`"$Out`"",
    "--trace-startup-duration=$Seconds", "--trace-startup-format=json", $Url
)) | Out-Null

# The browser flushes the trace after the duration elapses; wait for the file, then shut down.
$deadline = (Get-Date).AddSeconds($Seconds + 30)
while (-not (Test-Path $Out) -or (Get-Item $Out).Length -eq 0) {
    if ((Get-Date) -gt $deadline) { break }
    Start-Sleep -Milliseconds 500
}
Start-Sleep -Seconds 2
Stop-TraceBrowser
Remove-Item -Recurse -Force $profileDir -ErrorAction SilentlyContinue

if (-not (Test-Path $Out)) { throw "Trace was not written." }
Write-Output $Out
