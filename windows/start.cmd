@echo off
cd /d "%~dp0"
rem Server mit Waechter starten (startet ihn bei Absturz selbst neu), falls er noch nicht laeuft
curl -s -o nul http://127.0.0.1:8420/api/settings
if errorlevel 1 start "" /b "%~dp0python\pythonw.exe" "%~dp0waechter.py"

rem Warten bis der Server antwortet (max. 60 Sekunden)
set /a n=0
:wait
curl -s -o nul http://127.0.0.1:8420/api/settings
if not errorlevel 1 goto open
set /a n+=1
if %n% geq 60 goto open
timeout /t 1 /nobreak >nul
goto wait

:open
rem Edge im Vollbild-Kioskmodus mit eigenem Profil (Ton ohne Klick erlaubt).
rem Nach dem Einschalten kann Edge gerade ein Update abschliessen und der erste Start scheitert:
rem darum pruefen, ob der Kiosk wirklich laeuft, und bis zu 5-mal neu versuchen.
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=msedge"
set /a t=0
:edge
call :kiosk_laeuft
if not errorlevel 1 goto ende
set /a t+=1
if %t% gtr 5 goto ende
start "" "%EDGE%" --kiosk http://127.0.0.1:8420/ --edge-kiosk-type=fullscreen --no-first-run --user-data-dir="%LOCALAPPDATA%\Dartrunde\edge-profil" --autoplay-policy=no-user-gesture-required
timeout /t 15 /nobreak >nul
goto edge

:kiosk_laeuft
powershell -NoProfile -Command "if (Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -like '*--kiosk*8420*' }) { exit 0 } else { exit 1 }"
exit /b %errorlevel%

:ende
