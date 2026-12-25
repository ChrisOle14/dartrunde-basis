# Dartrunde Installer: kopiert die App, laedt ein eigenes Python (ohne Systemeingriff),
# legt Desktop-Verknuepfung und Autostart an.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # Downloads sonst sehr langsam

# Externe Programme (python, pip, cmd) schreiben Hinweise nach stderr. Windows PowerShell
# wertet das bei "Stop" als Abbruch. Darum laufen sie hier mit "Continue", nur der Exit-Code zaehlt.
function Invoke-Quiet {
    param([string]$Exe, [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest)
    $ErrorActionPreference = "Continue"
    & $Exe @Rest 2>&1 | Out-Null
    return $LASTEXITCODE
}
$src    = Split-Path -Parent $PSScriptRoot
$target = Join-Path $env:LOCALAPPDATA "Dartrunde"
$pyDir  = Join-Path $target "python"
$pyVer  = "3.12.7"

Write-Host ""
Write-Host "  Dartrunde wird installiert ..." -ForegroundColor Yellow
Write-Host ""

New-Item -ItemType Directory -Force -Path $target | Out-Null

# 0) Laeuft schon eine alte Version? Erst beenden, damit danach die neue startet
$oldStop = Join-Path $target "stop.cmd"
if (Test-Path $oldStop) { $null = Invoke-Quiet "cmd.exe" "/c" "`"$oldStop`""; Start-Sleep -Seconds 1 }

# 1) App-Dateien kopieren (die Datenbank mit Spielern und Statistik bleibt unangetastet)
Copy-Item (Join-Path $src "server.py") $target -Force
Copy-Item (Join-Path $src "camera.py") $target -Force
Copy-Item (Join-Path $src "waechter.py") $target -Force
Copy-Item (Join-Path $src "requirements.txt") $target -Force
if (Test-Path (Join-Path $src "lokal.json")) { Copy-Item (Join-Path $src "lokal.json") $target -Force }
Copy-Item (Join-Path $src "static") $target -Recurse -Force
# Programm-Module (kern/): wie static mitkopieren
if (Test-Path (Join-Path $src "kern")) { Copy-Item (Join-Path $src "kern") $target -Recurse -Force }
Copy-Item (Join-Path $PSScriptRoot "start.cmd") $target -Force
Copy-Item (Join-Path $PSScriptRoot "start.vbs") $target -Force
Copy-Item (Join-Path $PSScriptRoot "stop.cmd") $target -Force
# Fertige Ansagen (stimme) und Finish-Videos: dazukopieren, eigene Dateien dort bleiben
foreach ($d in "stimme", "finish-videos") {
    $s = Join-Path $src $d
    if (Test-Path $s) {
        $t = Join-Path $target $d
        New-Item -ItemType Directory -Force -Path $t | Out-Null
        Copy-Item (Join-Path $s "*") $t -Recurse -Force
    }
}
Write-Host "  [ok] App-Dateien kopiert nach $target"

# 2) Eigenes Python (Embeddable, ca. 10 MB) - nur beim ersten Mal
if (-not (Test-Path (Join-Path $pyDir "pythonw.exe"))) {
    $zip = Join-Path $env:TEMP "dartrunde-python.zip"
    $url = "https://www.python.org/ftp/python/$pyVer/python-$pyVer-embed-amd64.zip"
    Write-Host "  ... lade Python $pyVer herunter"
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath $pyDir -Force
    Remove-Item $zip -Force
    Write-Host "  [ok] Python bereit"
} else {
    Write-Host "  [ok] Python schon vorhanden"
}

# 2b) Python-Pakete: OpenCV (Kameras), edge-tts (Stimme), cryptography (Updates pruefen)
$py = Join-Path $pyDir "python.exe"
$pth = Get-ChildItem $pyDir -Filter "python*._pth" | Select-Object -First 1
if ($pth) { (Get-Content $pth.FullName) -replace '^#\s*import site', 'import site' | Set-Content $pth.FullName }
if ((Invoke-Quiet $py "-m" "pip" "--version") -ne 0) {
    $gp = Join-Path $env:TEMP "get-pip.py"
    Invoke-WebRequest -Uri "https://bootstrap.pypa.io/get-pip.py" -OutFile $gp -UseBasicParsing
    $null = Invoke-Quiet $py $gp "--no-warn-script-location"
    Remove-Item $gp -Force -ErrorAction SilentlyContinue
}
# Alle Pakete in festen Versionen aus requirements.txt (dieselbe Liste wie unter Linux).
# Passt schon alles, ist das in Sekunden durch und braucht kein Internet.
Write-Host "  ... Python-Pakete (OpenCV, Stimme, Unterschrift-Pruefung), beim ersten Mal ein paar Minuten"
$req = Join-Path $src "requirements.txt"
$null = Invoke-Quiet $py "-m" "pip" "install" "--no-warn-script-location" "-r" $req
if ((Invoke-Quiet $py "-c" "import cv2") -eq 0) { Write-Host "  [ok] OpenCV bereit" } else { Write-Host "  [!] OpenCV konnte nicht installiert werden. Die App laeuft trotzdem, nur ohne Kameras." -ForegroundColor Red }
if ((Invoke-Quiet $py "-c" "import edge_tts") -eq 0) { Write-Host "  [ok] Florian-Stimme bereit" } else { Write-Host "  [!] edge-tts fehlt noch, der Server laedt es spaeter selbst nach." -ForegroundColor Yellow }
if ((Invoke-Quiet $py "-c" "import cryptography") -eq 0) { Write-Host "  [ok] Unterschrift-Pruefung bereit" } else { Write-Host "  [!] cryptography fehlt: Updates koennen nicht geprueft werden. Bitte mit Internet den Installer nochmal starten." -ForegroundColor Red }

# 3b) Autodarts belegt sonst die Kameras: aus dem Autostart nehmen (mit Sicherung, umkehrbar)
$bak = Join-Path $target "autodarts-sicherung"
New-Item -ItemType Directory -Force -Path $bak | Out-Null
$moved = 0
try {
    foreach ($key in @("HKCU:\Software\Microsoft\Windows\CurrentVersion\Run", "HKLM:\Software\Microsoft\Windows\CurrentVersion\Run")) {
        if (-not (Test-Path $key)) { continue }
        $props = Get-ItemProperty $key
        foreach ($p in $props.PSObject.Properties) {
            if ($p.Name -like "PS*") { continue }
            if ("$($p.Name) $($p.Value)" -match "autodarts") {
                try {
                    Add-Content (Join-Path $bak "run-eintraege.txt") "$key|$($p.Name)|$($p.Value)"
                    Remove-ItemProperty -Path $key -Name $p.Name -ErrorAction Stop
                    $moved++
                } catch { }
            }
        }
    }
    foreach ($dir in @([Environment]::GetFolderPath("Startup"), [Environment]::GetFolderPath("CommonStartup"))) {
        Get-ChildItem $dir -Filter "*autodarts*" -ErrorAction SilentlyContinue | ForEach-Object {
            try { Move-Item $_.FullName $bak -Force -ErrorAction Stop; $moved++ } catch { }
        }
    }
    Get-Process | Where-Object { $_.ProcessName -match "autodarts" } | ForEach-Object { try { $_ | Stop-Process -Force -ErrorAction Stop } catch { } }
} catch { }
if ($moved -gt 0) { Write-Host "  [ok] Autodarts startet nicht mehr automatisch (Sicherung in $bak)" }
else { Write-Host "  [ok] Kein Autodarts-Autostart gefunden" }

# 3c) Handy-Fernbedienung: Windows-Firewall fuer das Heimnetz (privates Netz) oeffnen.
#     Braucht einmal Admin-Rechte, dafuer fragt Windows kurz nach ("Ja" klicken).
$pyw = Join-Path $pyDir "pythonw.exe"
$fw = "Remove-NetFirewallRule -DisplayName 'Dartrunde' -ErrorAction SilentlyContinue; " +
      "New-NetFirewallRule -DisplayName 'Dartrunde' -Direction Inbound -Action Allow -Profile Private -Program '$pyw' | Out-Null; " +
      "New-NetFirewallRule -DisplayName 'Dartrunde' -Direction Inbound -Action Allow -Profile Private -Protocol TCP -LocalPort 8420 | Out-Null"
try {
    Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList "-NoProfile -ExecutionPolicy Bypass -Command `"$fw`"" -ErrorAction Stop
    Write-Host "  [ok] Handy-Zugriff im Heimnetz freigegeben"
} catch {
    Write-Host "  [!] Firewall nicht geaendert. Das Handy geht evtl. erst, wenn Windows einmal fragt und du 'Zulassen' klickst." -ForegroundColor Yellow
}

# 3) Verknuepfungen: Desktop und Autostart
$shell = New-Object -ComObject WScript.Shell
$vbs   = Join-Path $target "start.vbs"
$links = @(
    (Join-Path ([Environment]::GetFolderPath("Desktop")) "Dartrunde.lnk"),
    (Join-Path ([Environment]::GetFolderPath("Startup")) "Dartrunde.lnk")
)
foreach ($l in $links) {
    $s = $shell.CreateShortcut($l)
    $s.TargetPath = "$env:WINDIR\System32\wscript.exe"
    $s.Arguments = "`"$vbs`""
    $s.WorkingDirectory = $target
    $s.IconLocation = "$env:WINDIR\System32\shell32.dll,137"
    $s.Description = "Dartrunde starten"
    $s.Save()
}
Write-Host "  [ok] Desktop-Verknuepfung und Autostart angelegt"

Write-Host ""
Write-Host "  Fertig! Dartrunde startet jetzt und ab sofort bei jedem Hochfahren im Vollbild." -ForegroundColor Green
Write-Host "  Vollbild verlassen: Alt+F4"
Write-Host ""
Start-Process "$env:WINDIR\System32\wscript.exe" -ArgumentList "`"$vbs`""
