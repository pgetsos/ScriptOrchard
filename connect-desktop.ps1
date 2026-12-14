[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$')][string]$Staging,
  [ValidateRange(1,65535)][int]$OllamaPort=11434,
  [ValidateRange(1,65535)][int]$WriterPort=3017,
  [ValidateRange(1,65535)][int]$LocalPort=3018,
  [switch]$CheckOnly
)
$ErrorActionPreference='Stop'
$models=Invoke-RestMethod -Uri "http://127.0.0.1:$OllamaPort/api/tags" -TimeoutSec 6
$localModels=@($models.models | Where-Object { !$_.PSObject.Properties['remote_host'] -and !$_.PSObject.Properties['remote_model'] -and $_.name -notmatch 'cloud' })
if(!$localModels.Count){throw 'No local models installed. Install your preferred model first'}
Write-Output ("Local Ollama models: "+($localModels.name -join ', '))
$ssh=(Get-Command ssh.exe -CommandType Application -ErrorAction Stop).Source
if($CheckOnly){return}
Write-Output "Open http://127.0.0.1:$LocalPort once connected. Keep this window open. Ctrl+C disconnects."
& $ssh -N -T -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ForwardAgent=no -R "127.0.0.1:11435:127.0.0.1:$OllamaPort" -L "127.0.0.1:$LocalPort`:127.0.0.1:$WriterPort" $Staging
if($LASTEXITCODE -ne 0){throw "SSH failed with exit code $LASTEXITCODE"}
