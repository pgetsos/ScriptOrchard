#define Product "Script Orchard Desktop Bridge"
[Setup]
AppId=ScriptOrchardDesktopBridge
AppName={#Product}
AppVersion={#Version}
AppPublisher=Script Orchard
AppPublisherURL=https://github.com/pgetsos/ScriptOrchard
DefaultDirName={localappdata}\Programs\Script Orchard Desktop Bridge
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\ScriptOrchard.exe
OutputBaseFilename=ScriptOrchard-DesktopBridge-{#Version}-windows-x64-Setup
OutputDir={#Output}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
SetupLogging=no
[Tasks]
Name: startup; Description: "Start Desktop Bridge when I sign in to Windows"; Flags: unchecked
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked
[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
[Icons]
Name: "{userprograms}\{#Product}"; Filename: "{app}\ScriptOrchard.exe"; WorkingDir: "{app}"
Name: "{userstartup}\{#Product}"; Filename: "{app}\ScriptOrchard.exe"; WorkingDir: "{app}"; Tasks: startup
Name: "{userdesktop}\{#Product}"; Filename: "{app}\ScriptOrchard.exe"; WorkingDir: "{app}"; Tasks: desktopicon
[InstallDelete]
Type: files; Name: "{userstartup}\{#Product}.lnk"; Check: not WizardIsTaskSelected('startup')
Type: files; Name: "{userdesktop}\{#Product}.lnk"; Check: not WizardIsTaskSelected('desktopicon')
Type: files; Name: "{app}\.updates\current.json"
[Run]
Filename: "{app}\ScriptOrchard.exe"; WorkingDir: "{app}"; Description: "Start Desktop Bridge"; Flags: postinstall nowait skipifsilent
[Code]
var
  Mode: TInputOptionWizardPage;
  Address: TInputQueryWizardPage;

procedure InitializeWizard;
begin
  Mode := CreateInputOptionPage(wpWelcome, 'Connect to your workspace',
    'Where is your Script Orchard server?',
    'Choose a connection. You can change it later under Edit bridge settings in the tray.', True, False);
  Mode.Add('This computer (Docker or Node.js)');
  Mode.Add('HTTPS server');
  Mode.Add('SSH tunnel using a trusted host and key');
  Mode.Add('Allow insecure HTTP (unencrypted network connection)');
  Mode.SelectedValueIndex := 0;
  Address := CreateInputQueryPage(Mode.ID, 'Connection settings',
    'Choose the address and ports for Desktop Bridge.', '');
  Address.Add('Server host or SSH alias', False);
  Address.Add('Server port', False);
  Address.Add('Local browser port', False);
  Address.Values[2] := '3019';
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := ((PageID = Mode.ID) or (PageID = Address.ID)) and FileExists(ExpandConstant('{app}\bridge.json'));
end;

procedure CurPageChanged(PageID: Integer);
begin
  if PageID <> Address.ID then exit;
  Address.Edits[0].Enabled := Mode.SelectedValueIndex <> 0;
  Address.SubCaptionLabel.Caption := 'Enter a host name without a protocol or path. For SSH, use an alias or user@host.';
  if Mode.SelectedValueIndex = 0 then Address.Values[0] := '127.0.0.1'
  else Address.Values[0] := '';
  if Mode.SelectedValueIndex = 1 then Address.Values[1] := '443'
  else Address.Values[1] := '3017';
  if Mode.SelectedValueIndex = 3 then
    Address.SubCaptionLabel.Caption := 'Warning: passwords, tokens and writing can be read or changed in transit. Use only a trusted network. Enter the host without http://.';
end;

function ValidPort(S: String): Boolean;
var N: Integer;
begin
  N := StrToIntDef(S, 0);
  Result := (N > 0) and (N <= 65535) and (IntToStr(N) = S);
end;

function NextButtonClick(PageID: Integer): Boolean;
var Host, Allowed: String; I: Integer;
begin
  Result := True;
  if PageID <> Address.ID then exit;
  Host := Address.Values[0];
  Allowed := 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_';
  Result := Length(Host) > 0;
  if Result then Result := Pos(Host[1], Allowed) > 0;
  Allowed := Allowed + '.-';
  if Mode.SelectedValueIndex = 2 then Allowed := Allowed + '@';
  for I := 1 to Length(Host) do
    if Pos(Host[I], Allowed) = 0 then Result := False;
  Result := Result and ValidPort(Address.Values[1]) and ValidPort(Address.Values[2]);
  if Mode.SelectedValueIndex = 0 then Result := Result and (Address.Values[1] <> Address.Values[2]);
  if Mode.SelectedValueIndex = 2 then Result := Result and (Address.Values[2] <> '3018');
  if not Result then MsgBox('Check the host and ports. Use ports 1 to 65535. Keep the local port separate from the local server or SSH tunnel (3018).', mbError, MB_OK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Path, Data, Host, Port: String;
begin
  if CurStep <> ssPostInstall then exit;
  Path := ExpandConstant('{app}\bridge.json');
  if FileExists(Path) then exit;
  Host := Address.Values[0];
  Port := Address.Values[1];
  Data := '{"openBrowser":false,"bridgePort":' + Address.Values[2] + ',"port":' + Port;
  case Mode.SelectedValueIndex of
    1: Data := Data + ',"appUrl":"https://' + Host + ':' + Port + '"';
    2: Data := Data + ',"ssh":"' + Host + '"';
    3: Data := Data + ',"allowInsecureHttp":true,"appUrl":"http://' + Host + ':' + Port + '"';
  end;
  if not SaveStringToFile(Path, Data + '}', False) then RaiseException('Could not save bridge.json.');
end;
