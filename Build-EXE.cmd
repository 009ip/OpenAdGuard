@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Build-EXE.ps1"
if errorlevel 1 (
    echo.
    echo Build failed. See messages above.
    pause
    exit /b 1
)
pause
