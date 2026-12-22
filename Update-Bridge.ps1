[CmdletBinding()]
param([switch]$CheckOnly)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$revision=(Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3018/health' -MaximumRedirection 0 -TimeoutSec 6).Headers['X-Writer-Revision']
$revision=[string]$revision
if ($revision -cnotmatch '^[a-f0-9]{40}$') {throw 'Staging has no release revision.'}
$trusted=git config --local --get script-orchard.trustedRemote
if (!$trusted -or (git remote get-url origin) -cne $trusted) {throw 'Check the origin URL and pin it with git config --local script-orchard.trustedRemote <trusted-url> before enabling updates.'}
$env:GIT_TERMINAL_PROMPT='0'
$head=git ls-remote --exit-code origin refs/heads/master
if ($LASTEXITCODE -or ($head -split '\s+')[0] -cne $revision) {throw 'Waiting for matching master and staging builds'}
if ($CheckOnly) {Write-Output "Staging and master agree on $revision";return}
$base=Join-Path $PSScriptRoot 'private/releases'
$null=New-Item -ItemType Directory -Force -Path $base
if((Get-Item -LiteralPath $base).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Use a regular directory'}
$marker=Join-Path $base 'current'
if((Test-Path -LiteralPath $marker) -and ([IO.File]::ReadAllText($marker) -ceq $revision)){return}
if((git rev-parse HEAD) -ceq $revision -and !(Test-Path -LiteralPath $marker)){return}
git fetch --no-tags origin refs/heads/master
if($LASTEXITCODE -or (git rev-parse FETCH_HEAD) -cne $revision){throw 'Branch moved'}
git merge-base --is-ancestor HEAD $revision
if($LASTEXITCODE){throw 'Only fast-forward releases are allowed'}
# With an update key in this checkout, updates must be signed. For source code
# that is the commit's own signature, checked against the keys Git trusts here.
if(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'packaging/update-key.pub')){
 git verify-commit $revision
 if($LASTEXITCODE){throw 'The new version has no signature that Git trusts on this computer. Set gpg.ssh.allowedSignersFile, or update by hand after reviewing it.'}
}
$output=Join-Path $base $revision
if(!(Test-Path -LiteralPath $output)){
 $work=Join-Path $base ([guid]::NewGuid().ToString())
 $null=New-Item -ItemType Directory -Path $work
 $zip=$work+'.zip'
 git archive --format=zip -o $zip $revision
 if($LASTEXITCODE){throw 'Could not archive release'}
 Expand-Archive -LiteralPath $zip -DestinationPath $work
 Push-Location -LiteralPath $work
 try{
  npm.cmd ci --no-fund --no-audit
  if($LASTEXITCODE){throw 'Dependency update failed'}
  npm.cmd test
  if($LASTEXITCODE){throw 'Unit tests failed'}
  npm.cmd run build
  if($LASTEXITCODE){throw 'Bridge build failed'}
  node --check bridge.mjs
  if($LASTEXITCODE){throw 'Bridge syntax failed'}
 }finally{Pop-Location}
 if([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($work)) -ne $base -or [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($output)) -ne $base){throw 'Unexpected release path'}
 Move-Item -LiteralPath $work -Destination $output
}
if(!(Test-Path -LiteralPath (Join-Path $output 'dist/index.html'))){throw 'Incomplete release'}
[IO.File]::WriteAllText($marker,$revision)
