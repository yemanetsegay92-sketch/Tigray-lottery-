@echo off
setlocal
cd /d "%~dp0Station" || exit /b 1
"runtime\node.exe" dan-mart\check.cjs || (pause & exit /b 1)
echo PC2 Telegram, PC3 WhatsApp or PC4 imo only. Never use on PC1.
echo Uses the Default Chrome profile of this dedicated Windows user.
echo Creates an Operator desktop shortcut and opens the inbox at Windows sign-in.
set "confirm="
set /p "confirm=Type INSTALL to proceed: "
powershell.exe -NoProfile -Command "if($env:confirm -ne 'INSTALL'){exit 1}" || exit /b 1
set "station=%LOCALAPPDATA%\DanMart4\Operator"
if not exist "%station%" mkdir "%station%" || exit /b 1
robocopy operator "%station%" /E /R:1 /W:1 /XJ >nul
if errorlevel 8 (echo Installation failed & pause & exit /b 1)
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $exe=@($env:ProgramFiles,${env:ProgramFiles(x86)},$env:LOCALAPPDATA) | Where-Object {$_} | ForEach-Object {Join-Path $_ 'Google\Chrome\Application\chrome.exe'} | Where-Object {Test-Path -LiteralPath $_} | Select-Object -First 1; if(!$exe){throw 'Install Chrome first'}; $shell=New-Object -ComObject WScript.Shell; foreach($type in @('Desktop','Startup')){ $dir=[Environment]::GetFolderPath($type); if(!$dir){throw 'Windows folder unavailable'}; $link=$shell.CreateShortcut((Join-Path $dir 'Dan Mart Operator.lnk')); $link.TargetPath=$exe; $link.Arguments='--profile-directory=Default https://www.tigraylottery.com/admin/dan-mart?operator=1'; $link.Save() }; Start-Process -FilePath $exe -ArgumentList '--profile-directory=Default','chrome://extensions/'"
if errorlevel 1 (echo Setup failed. Check the Windows account and Chrome. & pause & exit /b 1)
echo In Chrome extensions enable Developer mode, then Load unpacked.
echo Choose this installed folder. If already loaded, click Reload instead.
echo %station%
echo Use Dan Mart Operator on the desktop to open this same profile.
pause
