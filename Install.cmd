@echo off
setlocal
title SAB Setup

set "APP=SimpleAdBlocker"
set "BASE=%LOCALAPPDATA%\%APP%"
set "TARGET=%BASE%\ext"
set "SRC=%~dp0ext"
set "LAUNCHER=%BASE%\Launch Edge.cmd"
if not exist "%SRC%\manifest.json" set "SRC=%~dp0"

if /i "%~1"=="--uninstall" goto :uninstall

if not exist "%SRC%\manifest.json" (
    echo  [X] ext\ folder not found next to this file.
    echo      Keep Install.cmd in the same folder as ext\.
    pause & exit /b 1
)

set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=msedge.exe"

echo  Installing...
if exist "%BASE%" rd /s /q "%BASE%"
mkdir "%TARGET%" 2>nul
xcopy "%SRC%\*" "%TARGET%\" /E /I /Y /Q >nul
if not exist "%TARGET%\manifest.json" ( echo  [X] copy failed. & pause & exit /b 1 )
echo  [+] files      %TARGET%

call :getid
reg add "HKCU\Software\Microsoft\Edge\Extensions\%EXTID%" /v path /t REG_SZ /d "%TARGET%" /f >nul
reg add "HKCU\Software\Microsoft\Edge\Extensions\%EXTID%" /v version /t REG_SZ /d "1.9" /f >nul
reg add "HKCU\Software\Microsoft\Edge\Extensions\%EXTID%" /v manifest_version /t REG_SZ /d "3" /f >nul
echo  [+] registered %EXTID%

>"%LAUNCHER%" echo @echo off
>>"%LAUNCHER%" echo taskkill /f /im msedge.exe ^>nul 2^>^&1
>>"%LAUNCHER%" echo timeout /t 1 ^>nul
>>"%LAUNCHER%" echo start "" "%EDGE%" --load-extension="%TARGET%" --profile-directory=Default

powershell -NoProfile -Command "$w=New-Object -ComObject WScript.Shell;$s=$w.CreateShortcut([IO.Path]::Combine($env:USERPROFILE,'Desktop','SAB Edge.lnk'));$s.TargetPath=$env:LAUNCHER;$s.IconLocation=$env:EDGE;$s.WorkingDirectory=$env:BASE;$s.Save()" 2>nul
echo  [+] shortcut   Desktop\SAB Edge.lnk

taskkill /f /im msedge.exe >nul 2>&1
start "" "%EDGE%" edge://extensions
echo.
echo  Done. Extension is loaded - open an exam page and hold right-click for 5s.
echo  Launch through "SAB Edge" on the desktop from now on.
echo.
pause
exit /b 0

:uninstall
call :getid
reg delete "HKCU\Software\Microsoft\Edge\Extensions\%EXTID%" /f >nul 2>&1
rd /s /q "%BASE%" 2>nul
del "%USERPROFILE%\Desktop\SAB Edge.lnk" >nul 2>&1
echo  Removed.
pause
exit /b 0

:getid
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "$p=$env:TARGET.ToUpper();$h=[Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::Unicode.GetBytes($p));$s='';foreach($b in $h[0..15]){$s+=$b.ToString('x2')};-join($s.ToCharArray()|%%{if($_ -match '[0-9]'){[char]([int][char]$_+49)}else{[char]([int][char]$_+10)}})"`) do set "EXTID=%%I"
exit /b 0