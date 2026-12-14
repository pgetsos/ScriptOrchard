param([string]$Compiler = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe")
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version' }
$name = "ScriptOrchard-DesktopBridge-$version-windows-x64"
$out = (Resolve-Path release/packages).Path
$zip = Join-Path $out "$name.zip"
$hash = (Get-FileHash $zip).Hash.ToLowerInvariant()
if ((Get-Content "$out/SHA256SUMS") -notcontains "$hash  $name.zip") { throw 'ZIP checksum mismatch' }
$work = Join-Path ([IO.Path]::GetTempPath()) ("orchard-" + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($work) | Out-Null
try {
  tar.exe -xf $zip -C $work
  if ($LASTEXITCODE) { throw 'Cannot extract portable ZIP' }
  & $Compiler /Q "/DVersion=$version" "/DPayload=$work\$name" "/DOutput=$out" packaging/bridge.iss
  if ($LASTEXITCODE) { throw 'Inno Setup compilation failed' }
  $setup = Join-Path $out "$name-Setup.exe"
  $sum = (Get-FileHash $setup).Hash.ToLowerInvariant()
  $lines = @(Get-Content "$out/SHA256SUMS" | Where-Object { !$_.EndsWith("  $name-Setup.exe") })
  [IO.File]::WriteAllText("$out/SHA256SUMS", (($lines + "$sum  $name-Setup.exe") -join "`n") + "`n", [Text.Encoding]::ASCII)
  Write-Output $setup
} finally {
  if ((Resolve-Path -LiteralPath $work).Path -eq $work -and (Split-Path $work -Leaf) -match '^orchard-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $work -Recurse -Force
  }
}
