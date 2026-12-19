[Setup]
AppId=ScriptOrchardStandalone
AppName=Script Orchard Desktop
AppVersion={#Version}
AppPublisher=Script Orchard
AppPublisherURL=https://github.com/pgetsos/ScriptOrchard
DefaultDirName={localappdata}\Programs\Script Orchard Desktop
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\ScriptOrchard.exe
OutputDir={#Output}
OutputBaseFilename=ScriptOrchard-Desktop-{#Version}-windows-x64-Setup
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
[Icons]
Name: "{userprograms}\Script Orchard Desktop"; Filename: "{app}\ScriptOrchard.exe"; WorkingDir: "{app}"
[Run]
Filename: "{app}\ScriptOrchard.exe"; WorkingDir: "{app}"; Description: "Open Script Orchard Desktop"; Flags: postinstall nowait skipifsilent
