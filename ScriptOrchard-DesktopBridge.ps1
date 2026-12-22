[CmdletBinding()]
param(
 [ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$')][string]$Staging,
 [ValidateRange(1,65535)][int]$WriterPort=3017,
 [ValidateRange(1,65535)][int]$OllamaPort=11434,
 [switch]$AutoStart,[switch]$RemoveAutoStart,[switch]$CheckOnly
)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$shortcut=Join-Path ([Environment]::GetFolderPath('Startup')) 'Script Orchard Desktop Bridge.lnk'
if($RemoveAutoStart){if(Test-Path -LiteralPath $shortcut){Remove-Item -LiteralPath $shortcut};return}
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if(!(Test-Path -LiteralPath 'dist/index.html')){throw 'Run npm ci and npm run build first.'}
if($Staging){$ssh=(Get-Command ssh.exe -CommandType Application | Select-Object -First 1).Source}
if($AutoStart){
 $link=(New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
 $link.TargetPath=(Get-Process -Id $PID).Path
 $link.Arguments='-NoProfile -WindowStyle Hidden -File "' + $PSCommandPath + '" -WriterPort '+$WriterPort+' -OllamaPort '+$OllamaPort
 if($Staging){$link.Arguments+=' -Staging '+$Staging}
 $link.WorkingDirectory=$PSScriptRoot
 $link.Save()
}
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$env:WRITER_PORT=if($Staging){'3018'}else{[string]$WriterPort}
$env:BRIDGE_PORT='3019'
if($Staging){$env:SCRIPT_ORCHARD_SSH_HOST=$Staging}
$env:OLLAMA_URL="http://127.0.0.1:$OllamaPort"
if($CheckOnly){& $node --check bridge.mjs;return}
$mutex=New-Object System.Threading.Mutex($false,'Local\ScriptOrchardBridge')
if(!$mutex.WaitOne(0)){return}
$script:tunnel=$null
$script:worker=$null
$script:release=''
$script:updater=$null
$script:nextUpdate=[DateTime]::MinValue
$optIn=Join-Path $PSScriptRoot 'private/auto-update'
function Update-WriterRelease {
 if(!$Staging -or !(Test-Path -LiteralPath $optIn)){return}
 if($script:updater -and !$script:updater.HasExited){return}
 if([DateTime]::UtcNow -lt $script:nextUpdate){return}
 $script:nextUpdate=[DateTime]::UtcNow.AddMinutes(15)
 $argsUpdate='-NoProfile -File "'+(Join-Path $PSScriptRoot 'Update-Bridge.ps1')+'"'
 $script:updater=Start-Process -FilePath (Get-Process -Id $PID).Path -WindowStyle Hidden -ArgumentList $argsUpdate -PassThru -RedirectStandardError (Join-Path $PSScriptRoot 'private/update-error.log')
}
function Start-WriterConnection {
 if($Staging -and (!$script:tunnel -or $script:tunnel.HasExited)){
 $script:tunnel=Start-Process -FilePath $ssh -ArgumentList "-N -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ForwardAgent=no -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:3018:127.0.0.1:$WriterPort $Staging" -PassThru -WindowStyle Hidden
 }
 $marker=Join-Path $PSScriptRoot 'private/releases/current'
 $release=''
 if($Staging -and (Test-Path -LiteralPath $optIn) -and (Test-Path -LiteralPath $marker)){
  $candidate=[IO.File]::ReadAllText($marker)
  if($candidate -cmatch '^[0-9a-f]{40}$' -and (Test-Path -LiteralPath "private/releases/$candidate/bridge.mjs")){$release=$candidate}
 }
 if($script:worker -and $script:worker.HasExited -and $script:release -and $script:worker.ExitCode -ne 0){
  if(Test-Path -LiteralPath $optIn){[IO.File]::Move($optIn,$optIn+'.failed-'+[DateTime]::UtcNow.Ticks)}
  $release=''
 }
 if($script:worker -and !$script:worker.HasExited -and $release -ne $script:release){
  $script:worker.Kill()
  $script:worker.WaitForExit()
 }
 if(!$script:worker -or $script:worker.HasExited){
 $script:release=$release
 $entry=if($release){"private/releases/$release/bridge.mjs"}else{'bridge.mjs'}
 $script:worker=Start-Process -FilePath $node -WorkingDirectory $PSScriptRoot -ArgumentList $entry -PassThru -WindowStyle Hidden
 }
}
function Stop-WriterConnection {
 foreach($process in @($script:tunnel,$script:worker)){if($process -and !$process.HasExited){$process.Kill();$process.WaitForExit()}}
}
$icon=New-Object System.Windows.Forms.NotifyIcon
$icon.Icon=[System.Drawing.SystemIcons]::Application
$icon.Text='Script Orchard Desktop Bridge'
$menu=New-Object System.Windows.Forms.ContextMenuStrip
$null=$menu.Items.Add('Open Script Orchard',$null,{Start-Process 'http://127.0.0.1:3019'})
$null=$menu.Items.Add('Reconnect',$null,{Stop-WriterConnection;Start-WriterConnection})
$null=$menu.Items.Add('Sign in to Claude',$null,{
 $pathToClaude=& $node --input-type=module -e "import { cliPaths } from './providers.mjs'; console.log(cliPaths('claude')[0] || '')"
 $cli=if($pathToClaude){Get-Command $pathToClaude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1}
 if($cli){Start-Process -FilePath $cli.Source -ArgumentList 'auth login'}
 else{[void][System.Windows.Forms.MessageBox]::Show("Run npm run claude:install in the Script Orchard directory, then reconnect the bridge.","Claude Code is optional")}
})
$null=$menu.Items.Add('Sign in to ChatGPT',$null,{
 $cli=Get-Command codex.exe -ErrorAction SilentlyContinue | Select-Object -First 1
 if($cli){Start-Process -FilePath $cli.Source -ArgumentList 'login'}
 else{$exe=Get-ChildItem "$env:LOCALAPPDATA\OpenAI\Codex\bin\*\codex.exe" | Sort-Object LastWriteTime | Select-Object -Last 1
 if($exe){Start-Process -FilePath $exe.FullName -ArgumentList 'login'}
 else{[void][System.Windows.Forms.MessageBox]::Show("Install Codex on this computer, then reconnect the bridge.","Codex is optional")}}
})
$null=$menu.Items.Add('Exit',$null,{[System.Windows.Forms.Application]::Exit()})
if($Staging){
 $updates=$menu.Items.Add('Automatic updates from deployed master')
 $updates.CheckOnClick=$true
 $updates.Checked=Test-Path -LiteralPath $optIn
 $updates.Add_Click({
  if($updates.Checked){[IO.File]::WriteAllText($optIn,'enabled');$script:nextUpdate=[DateTime]::MinValue}
  elseif(Test-Path -LiteralPath $optIn){[IO.File]::Move($optIn,$optIn+'.disabled-'+[DateTime]::UtcNow.Ticks)}
 })
}
$icon.ContextMenuStrip=$menu
$icon.Visible=$true
$timer=New-Object System.Windows.Forms.Timer
$timer.Interval=12000
$timer.Add_Tick({Start-WriterConnection;Update-WriterRelease
 try{$null=Invoke-RestMethod "http://127.0.0.1:$env:WRITER_PORT/health" -TimeoutSec 2;$icon.Text='Script Orchard - connected'}
 catch{$icon.Text='Script Orchard - waiting for server'}
})
try{Start-WriterConnection;$timer.Start();[System.Windows.Forms.Application]::Run()}
finally{$timer.Stop();$icon.Dispose();Stop-WriterConnection;$mutex.ReleaseMutex();$mutex.Dispose()}
