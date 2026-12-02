@echo off
setlocal EnableExtensions
title SAB Setup

set "APP=SimpleAdBlocker"
set "BASE=%LOCALAPPDATA%\%APP%"
set "TARGET=%BASE%\ext"
set "SRC=%~dp0ext"

rem stale registrations from older builds (registry-based CRX installs)
set "OLDCID=llecpbkgmekeamhboadafkeaaggcpnnf"
set "OLDID=nkikhibblamebinichpfbgphfchpoppl"

if /i "%~1"=="--uninstall" goto :uninstall

if not exist "%SRC%\manifest.json" set "SRC=%~dp0"
if not exist "%SRC%\manifest.json" (
    echo  [X] ext folder not found next to this file.
    pause & exit /b 1
)

rem ---- locate Edge -------------------------------------------------
set "EDGE="
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined EDGE if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined EDGE if exist "%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe" set "EDGE=%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"

rem ---- read the version from the manifest ---------------------------
set "VER="
for /f "tokens=2 delims=:" %%V in ('findstr /c:"\"version\"" "%SRC%\manifest.json"') do set "VER=%%V"
set "VER=%VER: =%"
set "VER=%VER:"=%"
set "VER=%VER:,=%"
if not defined VER set "VER=1.0"

echo  Installing SAB %VER% ...
echo.

rem ---- copy the unpacked extension --------------------------------
if exist "%TARGET%" rd /s /q "%TARGET%" 2>nul
mkdir "%TARGET%" 2>nul
xcopy "%SRC%\*" "%TARGET%\" /E /I /Y /Q >nul
if not exist "%TARGET%\manifest.json" (
    echo  [X] Copy failed. Close Edge and run this again.
    pause & exit /b 1
)
echo  [+] files      %TARGET%

rem ---- remove the old registry-based CRX registration -------------
reg delete "HKCU\Software\Microsoft\Edge\Extensions\%OLDCID%" /f >nul 2>&1
reg delete "HKCU\Software\Microsoft\Edge\Extensions\%OLDID%" /f >nul 2>&1

rem ---- helper to reopen the extensions page later ------------------
>"%BASE%\SAB Extensions.cmd" echo @echo off
>>"%BASE%\SAB Extensions.cmd" echo start "" "%EDGE%" "edge://extensions"

echo.
echo  Finish in Edge (one time):
echo.
echo    1. Turn on  Developer mode
echo    2. Click    Load unpacked
echo    3. Paste this path, then click Select Folder:
echo.
echo       %TARGET%
echo.
echo  SAB then shows as enabled. Keep Developer mode on so it stays loaded.
echo.
echo  Opening Edge ...
if defined EDGE (
    start "" "%EDGE%" "edge://extensions"
) else (
    echo  Microsoft Edge was not found. Open edge://extensions manually.
)
echo.
pause
exit /b 0

:uninstall
reg delete "HKCU\Software\Microsoft\Edge\Extensions\%OLDCID%" /f >nul 2>&1
reg delete "HKCU\Software\Microsoft\Edge\Extensions\%OLDID%" /f >nul 2>&1
rd /s /q "%BASE%" 2>nul
echo  SAB files removed.
echo  In Edge, open edge://extensions and click Remove on SAB.
pause
exit /b 0
