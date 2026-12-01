<#
.SYNOPSIS
  Packages the extension into dist/.

.DESCRIPTION
  Copies extension/ plus LICENSE, PRIVACY.md and FORK_NOTES.md into
  dist/local-full-page-capture-<version>/ and zips it. With -Crx it also
  signs a .crx using keys/local-full-page-capture.pem (Chrome must be installed).

.EXAMPLE
  powershell -File scripts/build.ps1
  powershell -File scripts/build.ps1 -Crx
#>
param(
  [switch]$Crx
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root 'extension'
$dist = Join-Path $root 'dist'
$key = Join-Path $root 'keys\local-full-page-capture.pem'

$version = (Get-Content (Join-Path $src 'manifest.json') -Raw | ConvertFrom-Json).version
$name = "local-full-page-capture-$version"
$out = Join-Path $dist $name

if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $out | Out-Null

Copy-Item -Recurse (Join-Path $src '*') $out
foreach ($f in 'LICENSE', 'PRIVACY.md', 'FORK_NOTES.md') {
  Copy-Item (Join-Path $root $f) $out
}

$zip = Join-Path $dist "$name.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip
Write-Host "Built $zip"

if ($Crx) {
  if (-not (Test-Path $key)) { throw "Signing key not found: $key" }
  $chrome = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $chrome) { throw 'chrome.exe not found' }

  # Chrome writes <dir>.crx next to the packed folder.
  $p = Start-Process -FilePath $chrome -Wait -PassThru -ArgumentList @(
    "--pack-extension=`"$out`"", "--pack-extension-key=`"$key`""
  )
  if ($p.ExitCode -ne 0) { throw "Chrome --pack-extension failed ($($p.ExitCode))" }
  Write-Host "Built $out.crx"
}
