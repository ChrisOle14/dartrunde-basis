# Dartrunde Basis

Eine werbefreie Dart-App zum Ausprobieren an einem eigenen Board: Drei USB-Kameras erkennen die Pfeile, der Fernseher zeigt das Spiel, das Handy ist die Fernbedienung. Alles läuft lokal auf deinem PC.

Das hier ist die Basisversion. Online-Spiel, Konten, automatische Updates, fertige Ansager-Stimmen, Videos und das trainierte Netz für die Erkennung sind nicht dabei.

## Was drin ist

- 301, 501 und 701 mit beliebig vielen Spielern oder Teams, Check-in und Check-out einstellbar
- Spiele & Training: Around the Clock, Cricket, Shanghai, Killer, Elimination, Halve-It, Highscore und Übungen
- Kameraerkennung mit drei Kameras. Pfeile ziehen heißt: Der Nächste ist dran.
- Alles am TV, Handy oder Tablet korrigierbar
- Statistik und Abzeichen je Spieler
- Licht über einen WLED-Controller oder eine WiZ-Lampe (freiwillig)

## Was man braucht

| Teil | Hinweis |
|---|---|
| PC mit Windows 10/11 oder Linux | ein kleiner Büro-PC reicht |
| Fernseher oder Monitor | gedacht für 1920×1080 |
| Drei USB-Kameras im Ring um das Board | getestet mit OV9732, 1280×720. Ohne Kameras trägt man die Pfeile von Hand ein. |
| Gutes, gleichmäßiges Licht am Board | wichtig für die Erkennung |

## Installieren

Zum Installieren braucht der PC Internet.

**Windows:** oben auf **Code** und **Download ZIP**, entpacken, doppelt auf `Installieren.bat` klicken.

**Linux** (Ubuntu oder Debian, Python 3.10 oder neuer):

```bash
sudo apt install python3 python3-venv
bash Installieren.sh
```

Die App startet danach im Vollbild und bei jedem Hochfahren. Der Installer nimmt Autodarts aus dem Autostart, weil es sonst die Kameras belegt. Unter Windows holt `Deinstallieren.bat` das zurück.

## Erstes Spiel

1. **Kameras kalibrieren:** oben „Kameras“ öffnen, je Kamera „Automatisch kalibrieren“ und einmal auf die Doppel-20 tippen. Danach liegt ein pinkes Gitter auf dem Board.
2. **Spieler anlegen:** auf der Startseite „Neuer Spieler“.
3. **Spieler antippen, Regeln wählen, Spiel starten.**
4. Werfen, Pfeile ziehen, der Nächste ist dran. Falsch erkannte Pfeile über „Korrigieren“ ändern.

**Handy:** den QR-Code auf der Startseite scannen. Handy und PC müssen im selben WLAN sein.

## Gut zu wissen

- Die Erkennung arbeitet hier ohne neuronales Netz und kann deshalb häufiger danebenliegen, vor allem bei Pfeilen nah am Draht.
- Spieler und Statistik liegen nur auf deinem PC (`dartrunde.db` im Programmordner).
- Ein Teil der Texte im Programm erwähnt noch Funktionen, die in der Basisversion fehlen.
- Die Ansagen erzeugt der PC beim ersten Mal selbst über die kostenlose Microsoft-Stimme, dafür braucht er Internet.
- Freche Sprüche nach schlechten Runden gehören dazu. Wer das nicht mag, schaltet in den Optionen den Ansager aus.

## Fehler melden

Fehler und Ideen gern als Issue hier im Repository.

Nutzung auf eigene Gefahr. `static/qrcode.js` stammt von Kazuhiko Arase (MIT-Lizenz).
