; Academic Sector Matcher kurulum dosyası (Inno Setup 6).
;
;   1) .venv\Scripts\python -m PyInstaller packaging\academic-sector-matcher.spec --noconfirm --distpath dist --workpath build
;   2) "%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe" packaging\academic-sector-matcher.iss
;
; Çıktı: dist\AcademicSectorMatcher-Kurulum.exe. Kullanıcı başına kurulur (yönetici izni istemez): ayarlar, anahtarlar
; ve önbellek kurulum klasöründe (.runtime) tutulduğu için klasörün yazılabilir olması gerekir.

#define AppName "Academic Sector Matcher"
#define AppVersion "1.0.0"
#define AppExe "AcademicSectorMatcher.exe"

[Setup]
AppId={{9C4A1E57-2B8D-4F36-A0C3-7E5D1B2F8A64}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Academic Sector Matcher
AppComments=Üniversite ve sanayi eşleştirme
DefaultDirName={localappdata}\Programs\AcademicSectorMatcher
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=AcademicSectorMatcher-Kurulum
SetupIconFile=asm.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
WizardStyle=modern
WizardImageFile=wizard-large.bmp
WizardSmallImageFile=wizard-small.bmp
Compression=lzma2/max
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0

[Languages]
Name: "turkish"; MessagesFile: "compiler:Languages\Turkish.isl"

[Tasks]
Name: "desktopicon"; Description: "Masaüstüne kısayol oluştur"; GroupDescription: "Kısayollar:"

[Files]
Source: "..\dist\AcademicSectorMatcher\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; Uygulama penceresi Edge WebView2 ister; yoksa Microsoft'un küçük kurucusu çalışır (internetten indirir).
Source: "MicrosoftEdgeWebview2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: NeedsWebView2

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{group}\{#AppName} kaldır"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Microsoft Edge WebView2 kuruluyor…"; Flags: waituntilterminated; Check: NeedsWebView2
Filename: "{app}\{#AppExe}"; Description: "{#AppName} uygulamasını şimdi başlat"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Uygulamanın çalışırken oluşturduğu ayar, anahtar ve önbellek dosyaları da kaldırılır.
Type: filesandordirs; Name: "{app}\_internal\.runtime"

[Code]
const WV2 = '\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function HasWebView2(Root: Integer; Key: String): Boolean;
var V: String;
begin
  Result := RegQueryStringValue(Root, Key + WV2, 'pv', V) and (V <> '') and (V <> '0.0.0.0');
end;

{ WebView2 makine geneline (HKLM) ya da kullanıcıya (HKCU) kurulmuş olabilir. }
function NeedsWebView2: Boolean;
begin
  Result := not (HasWebView2(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients')
              or HasWebView2(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients')
              or HasWebView2(HKCU, 'Software\Microsoft\EdgeUpdate\Clients'));
end;
