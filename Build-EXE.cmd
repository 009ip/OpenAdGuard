@echo off
setlocal
set "HERE=%~dp0"
set "OUT=%HERE%SAB-Setup.exe"
set "SED=%HERE%build.sed"

if not exist "%HERE%ext\manifest.json" ( echo ext\ missing. & pause & exit /b 1 )
if not exist "%SystemRoot%\System32\iexpress.exe" ( echo iexpress not found. & pause & exit /b 1 )

>"%SED%" echo [Version]
>>"%SED%" echo Class=IEXPRESS
>>"%SED%" echo SEDVersion=3
>>"%SED%" echo [Options]
>>"%SED%" echo PackagePurpose=InstallApp
>>"%SED%" echo ShowInstallProgramWindow=1
>>"%SED%" echo HideExtractAnimation=0
>>"%SED%" echo UseLongFileName=1
>>"%SED%" echo InsideCompressed=0
>>"%SED%" echo CAB_FixedSize=0
>>"%SED%" echo CAB_ResvCodeSigning=0
>>"%SED%" echo RebootMode=N
>>"%SED%" echo InstallPrompt=
>>"%SED%" echo DisplayLicense=
>>"%SED%" echo FinishMessage=
>>"%SED%" echo TargetName=%OUT%
>>"%SED%" echo FriendlyName=SAB Setup
>>"%SED%" echo AppLaunched=Install.cmd
>>"%SED%" echo PostInstallCmd=^<None^>
>>"%SED%" echo AdminQuietInstCmd=
>>"%SED%" echo UserQuietInstCmd=
>>"%SED%" echo SourceFiles=SourceFiles
>>"%SED%" echo [Strings]
>>"%SED%" echo FILE0="Install.cmd"
>>"%SED%" echo FILE1="ext\manifest.json"
>>"%SED%" echo FILE2="ext\background.js"
>>"%SED%" echo FILE3="ext\content.js"
>>"%SED%" echo FILE4="ext\bypass.js"

start /wait "" "%SystemRoot%\System32\iexpress.exe" /N "%SED%"
del "%SED%" >nul 2>&1
if exist "%OUT%" ( echo. & echo Built: %OUT% ) else ( echo Build failed. )
pause