@echo off
setlocal
cd /d "%~dp0"
powershell.exe -ExecutionPolicy Bypass -File ".\scripts\start-agency.ps1"
endlocal
