[Setup]
ChangesAssociations=yes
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
SetupIconFile=icon.ico
OutputDir={#Output}
OutputBaseFilename=ScriptOrchard-Desktop-{#Version}-windows-x64-Setup
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
[Icons]
Name: "{userprograms}\Script Orchard Desktop"; Filename: "{app}\ScriptOrchard.exe"; WorkingDir: "{app}"; AppUserModelID: "io.github.pgetsos.ScriptOrchard"
[Registry]
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\shell\open\command"; ValueType: string; ValueData: """{app}\ScriptOrchard.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".docx"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".fountain"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".fdx"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".md"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".markdown"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".txt"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".rtf"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".json"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".zip"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\ScriptOrchard.exe\SupportedTypes"; ValueType: string; ValueName: ".scriptorchard"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\.scriptorchard\OpenWithProgids"; ValueType: string; ValueName: "ScriptOrchard.Project"; ValueData: ""; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\ScriptOrchard.Project"; ValueType: string; ValueData: "Script Orchard project"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\ScriptOrchard.Project\shell\open\command"; ValueType: string; ValueData: """{app}\ScriptOrchard.exe"" ""%1"""
[Run]
Filename: "{app}\ScriptOrchard.exe"; WorkingDir: "{app}"; Description: "Open Script Orchard Desktop"; Flags: postinstall nowait skipifsilent
