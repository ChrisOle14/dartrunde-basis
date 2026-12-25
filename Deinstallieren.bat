@echo off
rem Entfernt Autostart und Desktop-Verknuepfung. Spieler und Statistik bleiben erhalten.
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Dartrunde.lnk" 2>nul
for /f "usebackq tokens=*" %%d in (`powershell -NoProfile -Command "[Environment]::GetFolderPath('Desktop')"`) do del "%%d\Dartrunde.lnk" 2>nul
call "%LOCALAPPDATA%\Dartrunde\stop.cmd"
rem Autodarts-Autostart wiederherstellen, falls der Installer ihn abgeschaltet hat
powershell -NoProfile -ExecutionPolicy Bypass -Command "$b=Join-Path $env:LOCALAPPDATA 'Dartrunde\autodarts-sicherung'; if(Test-Path $b){ $f=Join-Path $b 'run-eintraege.txt'; if(Test-Path $f){ Get-Content $f | %%{ $k,$n,$v=$_ -split '\|',3; try{ New-ItemProperty -Path $k -Name $n -Value $v -Force | Out-Null }catch{} }; Remove-Item $f }; Get-ChildItem $b -Filter *.lnk | %%{ Move-Item $_.FullName ([Environment]::GetFolderPath('Startup')) -Force } }"
rem Firewall-Freigabe fuer die Handy-Fernbedienung entfernen (fragt nach Admin-Rechten)
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoProfile -Command Remove-NetFirewallRule -DisplayName \"Dartrunde\"'" >nul 2>&1
echo Autostart und Verknuepfung entfernt.
echo Deine Daten liegen weiter unter %LOCALAPPDATA%\Dartrunde (dartrunde.db).
pause
