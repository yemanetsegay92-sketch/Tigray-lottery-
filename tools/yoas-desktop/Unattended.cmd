@echo off
cd /d "%~dp0"
node.exe start.cjs --no-browser
if errorlevel 1 pause
