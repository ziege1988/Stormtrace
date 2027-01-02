# ⚡ Stormtrace – Gewitterwarnung mit eigener Wetterstation

Stormtrace verbindet deine **Ecowitt-Station mit Blitzsensor (bis 40 km)** mit kostenlosen Diensten
(DWD-Radar, amtliche DWD-Warnungen, Open-Meteo). Es berechnet eine **Warnstufe 0–5**, einen
**Intensitätsindex 0–100**, die **voraussichtliche Ankunftszeit**, **Hagelgröße** und **Böen** und
schickt Warnungen mit passender Priorität aufs Handy und auf den Mac.

**Laufende Kosten: 0 €.** Alle Bausteine nutzen Gratis-Tarife ohne Kreditkarte.

---

## Was du bekommst

| Baustein | Wofür | Kosten |
|---|---|---|
| **Cloudflare Worker** (`worker/`) | Prüft alle 2 min deine Station, wertet aus und verschickt Warnungen, auch wenn Handy und Mac aus sind | Gratis-Tarif |
| **App (PWA)** (`public/`) | Handy-App (iPhone/Android) und Mac-Fenster: Status, Radar, Blitzverlauf, Gewitterlage | wird vom Worker ausgeliefert |
| **Web Push** | Warnungen direkt aus der App auf den Sperrbildschirm (iPhone ab iOS 16.4 als Home-Bildschirm-App, Mac, Android), Dringlichkeit nach Stufe; Schlüssel erzeugt der Server selbst | kostenlos |
| **ntfy** (optional) | zweiter Push-Weg über die ntfy-App | kostenlos |
| **Scriptable-Widget** (`widgets/scriptable/`) | iPhone-Home- und Sperrbildschirm, unter macOS 14+ auch auf dem Mac-Schreibtisch | kostenlose App |
| **SwiftBar-Plugin** (`widgets/swiftbar/`) | Mac-Menüleiste: `⚡ 8 km · 16′` | kostenlos |
| **Übersicht-Widget** (`widgets/uebersicht/`) | Mac-Desktop-Widget | kostenlos |
| **Tablet-Ansicht** (`?tablet=1`) | Querformat-Dashboard ohne Push, z. B. als Webseiten-Karte in Home Assistant: Stationswerte mit 6/24/48-h-Verlaufsgrafiken und Windrose, Radar, Gewitterdaten, Warnung | kostenlos |

### Datenquellen

| Quelle | Daten | Hinweis |
|---|---|---|
| Deine Ecowitt-Station | Blitzentfernung, Blitzzähler, Böen, Wind, Druck, Temperatur, Regenrate | Cloud-API v3 oder Direkt-Upload |
| DWD RADOLAN über [Bright Sky](https://brightsky.dev) | Radar, 1 km, alle 5 min, **Nowcast bis +2 h** | nur Deutschland und Randgebiete |
| DWD-Warnungen über Bright Sky | Amtliche Warnungen und Vorabinformationen für deinen Standort, standardmäßig nur Gewitter, Sturm, Hagel und Starkregen (`DWD_EVENTS = "alle"` für alle), mit Beginn und Ende. Push sofort mit Zeitraum („morgen 14:00 – 20:00 Uhr, beginnt in 18 h“), Gefahren und DWD-Handlungsempfehlungen, dazu eine Erinnerung ~45 min vor Beginn. Angekündigte Warnungen heben die Warnstufe erst, wenn sie gelten. | |
| [Open-Meteo](https://open-meteo.com) | CAPE, Lifted Index, Scherung, Höhenwind, Nullgradgrenze, Modellböen | |

---

## Ansichten der App

> Die Rotationsanzeige ist eine Abschätzung (Helizität, Scherung, CAPE, Rechtsabweichung der Zelle, Kernintensität). Echte Mesozyklonen-Erkennung braucht Doppler-Radialwind; der ist über die kostenlose Bright-Sky-Schnittstelle nicht verfügbar.

| Reiter | Inhalt |
|---|---|
| **Live** | Von oben nach unten: **Sonar-Radar** · **Zusammenfassende Warnung** in Worten mit Verhaltenshinweisen (auch Text der Push-Meldungen) · (Wohnort in der Mitte, 25/50/100 km, Peilung, umlaufender Sweep, DWD-Radar mit Nowcast +2 h, Blitzring der Station, Zugkorridore mit Zeitbögen, Uhrzeiten und Chevrons ›››, vergangene Positionen, Rotationsring; keine Beschriftungen im Bild) · **Höhenwinde** geschichtet mit Windfahnen, Richtung, kn/km/h, Temperatur (jetzt/+3/+6/+9 h) · **Aktuell** (6 Stationswerte) · **Ankunft in … min** mit erwarteten Böen, Hagel, Regen, Blitzrate, Rotation · **Stormchaser-Parameter** (CAPE, LI, CIN, Lapse Rate, Bulk Shear, SRH, SCP, STP, SHIP, LCL …) · **Rekorde am Wohnort** (8 Kacheln, neue Rekorde überschreiben die alten) · ausklappbar: Meteogramm, Bewertung, Meldungen, Zelltabelle |
| **Atmosphäre** | Zeit-Höhen-Schnitt, Wind-Kompass (Hodograph mit Erklärung in Worten), Scherung 0–1/0–3/0–6 km, Helizität (SRH), Bunkers-Zugbahn, Zeit-Höhen-Schnitt der Windfahnen 10 m bis 250 hPa, Vertikalprofil |
| **Archiv** | Automatisch aufgezeichnete Gewitter (ab Stufe 3) mit Kennwerten, Verlauf, Radar-Clip; gemessene Hagelgröße, Schäden und Notizen lassen sich nachtragen; Export als JSON/PNG |

## So rechnet Stormtrace

* **Blitzrate und Trend:** Aus dem Blitzzähler der Station ergeben sich die Blitze pro 10, 30 und 60 Minuten.
  Steigt die Rate sprunghaft (z. B. 4 → 25 in 10 min), meldet Stormtrace einen **Blitzsprung**.
  Ein Blitzsprung kündigt oft Hagel oder Sturmböen an.
* **Annäherung:** Eine robuste Regression (Theil-Sen) der Blitzentfernung über die Zeit liefert Geschwindigkeit und Ankunftszeit.
  Einzelne kräftige Blitze, die der Sensor zu nah schätzt, verzerren das Ergebnis kaum.
* **Eigenes Radar mit Fusion:** Dein Sensor misst nur die *Entfernung*, keine Richtung. Stormtrace legt diesen
  Entfernungsring über das DWD-Radar und sucht die Gewitterzelle, die dazu passt. So entsteht die
  **Richtung**. Diese Zelle wird über mehrere Radarbilder verfolgt (Zuggeschwindigkeit und -richtung).
  Der DWD-Nowcast zeigt zusätzlich, wann Starkregen dein Zuhause erreicht.
* **Ankunftszeit als Spanne:** Bis zu drei unabhängige Schätzungen (Radar-Nowcast, Radar-Zellverfolgung, Blitzentfernung)
  werden nach ihrer Unsicherheit gewichtet zusammengeführt. Angezeigt wird eine Spanne, z. B. „in 18–26 min“.
* **Selbstlernend:** Der **Prognose-Check** im Archiv vergleicht nach jedem Gewitter die vorhergesagte mit der tatsächlichen
  Ankunft (Regenbeginn, Böenfront oder Blitze ≤ 3 km), getrennt je Quelle. Ab 3 Gewittern korrigiert Stormtrace jede Quelle
  um ihren typischen Versatz (Median, vorsichtig gewichtet, höchstens ±20 min). Was gelernt wurde, steht im Archiv.
* **Böenfront-Erkennung an deiner Station:** Steigt der Druck sprunghaft („Gewitternase“, ≥ 1,2 hPa) und fällt die Temperatur deutlich (≥ 3 °C),
  kommt die Böenfront gerade an.
* **Gewitterenergie:** Eigene Berechnung aus dem Open-Meteo-Profil (13 Druckflächen) mit Feuchtekorrektur:
  **MLCAPE** (durchmischte untere 100 hPa, realistisch am Nachmittag), **MUCAPE** (labilste Luft der unteren 300 hPa,
  erkennt abgehobene Nachtgewitter), dazu die Rechnung mit den Messwerten deiner Station. SCP nutzt MUCAPE, STP MLCAPE.
* **Starkregen-Potenzial:** Wasserdampf der Luftsäule (PWAT) und Corfidi-Vektoren: ist der Rückwärts-Vektor klein,
  bilden sich Zellen immer wieder über demselben Ort nach.
* **Hagel (Schätzung):** Significant Hail Parameter (SHIP) mit Feuchtkugel-Nullgradgrenze (WBZ, Schmelzen). Hinzu kommen Live-Hinweise:
  Temperatursturz bei Starkregen, Blitzsprung und sehr starke Radarkerne.
* **Böen (Schätzung):** Modellböen, Fallwind-Energie (DCAPE) und die an deiner Station gemessenen Böen.
* **Entwarnung** nach der 30/30-Regel: 30 Minuten ohne Blitz.

### Schnee und Schneeregen im Radar

RADOLAN misst nur die Niederschlagsmenge, nicht die Art. An kalten Tagen (Station unter 10 °C) holt der Server stündlich ein 9 × 9-Raster (±115 km) mit Temperatur, Taupunkt und Luftdruck von Open-Meteo (eine Anfrage) und berechnet daraus die **Feuchtkugeltemperatur Tw**. Die App färbt jeden Radarpunkt danach ein: Tw ≤ 0,5 °C Schnee (lavendel–violett), 0,5–1,5 °C Schneeregen (rosa), darüber Regen. Die eigene Station korrigiert das Modell: Die Differenz gemessene minus modellierte Tw wirkt am Haus voll und klingt mit der Entfernung ab (e-Faktor 30 km, höchstens ±4 K). Ohne Messung in der Fläche bleibt es eine Schätzung; an Hängen (Rhön) kann die Schneefallgrenze abweichen. Die Stärke in mm/h ist auf Regen geeicht und bei Schnee nur grob.

### Warnstufen und Push-Priorität

| Stufe | Bedeutung | Auslöser (Auszug) | Push-Priorität |
|---|---|---|---|
| 0 🟢 | Keine Gefahr | – | – |
| 1 🟡 | Gewitterlage möglich | Gewitterwahrscheinlichkeit ≥ 40 % | 2 (leise) |
| 2 🟠 | Gewitter in der Region | Blitze ≤ 40 km | 3 |
| 3 🟠 | Gewitter in der Nähe | Blitze ≤ 15 km, Annäherung mit Ankunft ≤ 45 min, Böen ≥ 60 km/h | 4 (hoch) |
| 4 🔴 | Unwettergefahr | Blitze ≤ 8 km, Blitzsprung, Böen ≥ 75 km/h, Hagel ≥ 2 cm, DWD „schwer“ | 5 (dringend) |
| 5 🟣 | Extreme Gefahr | Blitze ≤ 3 km bei hoher Rate, Böen ≥ 100 km/h, Hagel ≥ 4 cm, DWD „extrem“ | 5 (dringend) |

### Beispiel-Benachrichtigungen

```
🌩 Gewitterausblick: Potenzial hoch (65 %)               [Priorität 3, morgens 7–10 Uhr]
Organisation: Multizellen / Linien
CAPE bis 1600 J/kg, Scherung 14 m/s
Zugrichtung: aus WSW mit ~40 km/h
Hagel: Hagel 1–3 cm möglich
Böen: bis ~80 km/h

🟠 Gewitter in der Nähe: Blitze in 14 km · nähert sich · Ankunft ~24 min    [Priorität 4]
⚡ Blitze: nächster 14 km, 23 in 10 min (zunehmend), nähert sich (35 km/h)
📡 Zelle 15 km SW, Kern 64 mm/h, zieht mit 41 km/h
⏱ Ankunft ca. 17:42 (in 24 min, Radar-Nowcast (Starkregenkern))
🧊 Hagel: Hagel 1–3 cm möglich
💨 Böen: bis ~80 km/h (schwerer Sturm)

⚡ Gewitter verstärkt sich rasch                                     [Priorität 4]
🌪 Böenfront erreicht dich – Druck +2,1 hPa, Temperatur −6 °C        [Priorität 5]
💨 Sturmböe gemessen: 82 km/h                                        [Priorität 5]
✅ Entwarnung – seit 30 Minuten keine Blitze mehr                    [Priorität 2]
```

---

## Einrichtung (ca. 30 Minuten, einmalig)

👉 **Ausführliche Schritt-für-Schritt-Anleitung fürs Handy: [docs/EINRICHTUNG.md](docs/EINRICHTUNG.md)**. Die Kurzfassung folgt hier.

### 1. Ecowitt-Zugang erzeugen (geht am Handy)
Siehe [docs/ECOWITT-ZUGANG.md](docs/ECOWITT-ZUGANG.md). Danach hast du drei Werte: **Application Key**, **API Key** und die **MAC-Adresse**.

### 2. Push
Standard ist **Web Push**: App vom Home-Bildschirm (iPhone) bzw. aus dem Dock (Mac) öffnen → ⚙ → „Push auf diesem Gerät aktivieren“. Kein Konto, keine weitere App.
Optional zusätzlich **ntfy**: App installieren, ein langes zufälliges Thema abonnieren und als Secret `NTFY_TOPIC` eintragen.

### 3. Worker bei Cloudflare (gratis) veröffentlichen

**Variante A – nur mit dem Handy:**
1. Am Handy im Browser ein kostenloses Konto auf **dash.cloudflare.com** anlegen.
2. Die D1-Datenbank `stormtrace` ist bereits angelegt und in `wrangler.toml` eingetragen.
3. *Workers & Pages* → *Erstellen* → *Mit Git verbinden* → dieses GitHub-Repository wählen, Stammverzeichnis `worker`.
   Cloudflare baut und veröffentlicht den Worker dann bei jeder Änderung automatisch.
4. Worker → *Einstellungen* → *Variablen und Geheimnisse*: die Secrets unten jeweils mit dem Typ **Secret** eintragen.

**Variante B – am Mac im Terminal:** Dafür brauchst du Node.js.
```bash
git clone <dieses-repo> && cd Stormtrace/worker
npm install
npx wrangler login                       # kostenloses Cloudflare-Konto
npx wrangler d1 create stormtrace        # ausgegebene database_id in wrangler.toml eintragen
npx wrangler secret put ECOWITT_APP_KEY
npx wrangler secret put ECOWITT_API_KEY
npx wrangler secret put ECOWITT_MAC
npx wrangler secret put NTFY_TOPIC       # dein Thema aus Schritt 2
npx wrangler secret put APP_TOKEN        # beliebiges Passwort für App und Widgets
npx wrangler deploy
```
**Standort:** Am einfachsten in der App unter ⚙︎ → *Standort*: per GPS („Aktuellen Standort verwenden“) oder per Ortssuche. Er wird nur in deiner Cloudflare-Datenbank gespeichert, nicht im Code. Zum Speichern muss `APP_TOKEN` gesetzt sein. Alternativ kannst du die Secrets `HOME_LAT` und `HOME_LON` setzen oder die Koordinaten aus dem Ecowitt-Gerät übernehmen lassen.
Nach dem Deploy erhältst du eine Adresse wie `https://stormtrace.<name>.workers.dev`. Trage sie als `APP_URL` ein
und deploye noch einmal. Dann öffnet ein Tipp auf die Benachrichtigung direkt die App.

Prüfen:
* `https://…workers.dev/api/debug/ecowitt?token=<APP_TOKEN>` zeigt die Rohdaten deiner Station und die erkannten Werte.
* In der App: ⚙︎ → Token eintragen → „Test-Benachrichtigung“.

### 4. App aufs Handy und auf den Mac
* **iPhone:** Adresse in Safari öffnen → Teilen → „Zum Home-Bildschirm“.
* **Android:** in Chrome öffnen → „App installieren“.
* **Mac:** in Safari öffnen → Ablage → „Zum Dock hinzufügen“ (ab macOS 14).
* In der App über ⚙︎ das Token eintragen. Solange keine Verbindung besteht, zeigt die App eine **Demo** mit einem simulierten Unwetter.

### 5. Widgets
* **iPhone und Mac-Schreibtisch:** App *Scriptable* installieren, Inhalt von `widgets/scriptable/Stormtrace.js` einfügen, Adresse und Token eintragen.
  Ab macOS 14 lässt sich das iPhone-Widget über „Widgets bearbeiten“ auch auf den Mac-Schreibtisch legen.
* **Mac-Menüleiste:** [SwiftBar](https://swiftbar.app) installieren und `widgets/swiftbar/stormtrace.1m.sh` in den Plugin-Ordner legen.
* **Mac-Schreibtisch:** [Übersicht](https://tracesof.net/uebersicht/) mit `widgets/uebersicht/stormtrace-radar-klein.jsx`, `-mittel.jsx` oder `-gross.jsx`: rundes Radar mit Warnzeile, Klick öffnet die App.

### 6. Optional: schnellere Daten per Direkt-Upload
Über die Cloud-API kommen neue Stationswerte etwa im Minutentakt an. Beim Direkt-Upload schickt die Station selbst
die Werte, dazu den genauen **Zeitpunkt des letzten Blitzes**:
1. `npx wrangler secret put INGEST_TOKEN` (langer Zufallstext).
2. In der App **WS View Plus** → Gerät → *Weather Services* → *Customized*: Protokoll **Ecowitt**,
   Server `stormtrace.<name>.workers.dev`, Pfad `/ingest/<INGEST_TOKEN>`, Port 80, Intervall 60 s (kleinster Wert).
3. ⚠ **Nicht getestet:** Die Ecowitt-Gateways senden nur per HTTP. Ob `workers.dev` HTTP ohne Umleitung annimmt, ist nicht belegt.
   Falls nicht, bleibt die Cloud-API aktiv. Stormtrace schaltet automatisch zurück.

---

## Grenzen und offene Punkte (ehrlich)

* **Blitzsensor:** Der AS3935-Sensor (Ecowitt WH57) erfasst nur einen Teil der Blitze und schätzt die Entfernung in groben
  Stufen. Er liefert keine Richtung. Die Richtung kommt deshalb aus der Radar-Fusion.
* **Ecowitt-Freigabeseite:** `ecowitt.net/home/index?id=…` lädt ihre Daten nur mit Anmeldung. Ohne Schlüssel lässt sie sich nicht maschinell auslesen.
* **Ecowitt-API-Feldnamen:** Die Feldnamen der Cloud-API (`lightning.distance`, `lightning.count`) konnte ich nicht gegen die
  offizielle Dokumentation prüfen. Der Parser sucht deshalb mehrere Varianten. `/api/debug/ecowitt` zeigt dir die echten Daten.
* **Hagel und Böen** sind Abschätzungen. SHIP ist für die USA kalibriert und hier nur ein relativer Hinweis. Messungen gibt es nur für Böen an deiner Station.
* **Radar** (Bright Sky/DWD) deckt Deutschland und die Grenzregionen ab. Getestet mit echten Live-Daten: Dekodierung, 2-h-Nowcast, Pixelgröße (~0,95 km) und Gitterdrehung werden aus den Eckkoordinaten korrigiert.
* **CPU-Limit im Gratis-Tarif (10 ms):** Die Radar-Auswertung im Worker ist bewusst klein gehalten (40 km, nur bei Bedarf).
  Erscheinen im Cloudflare-Log „CPU exceeded“-Fehler, setze `RADAR_IN_WORKER = "false"`. Das App-Radar funktioniert dann weiterhin.
* **Kein Blitzortungsnetz eingebunden:** Blitzortung.org erlaubt keine Fremdnutzung der Daten, eine offizielle Gratis-API gibt es nicht.
  Die MTG-Blitzdaten von EUMETSAT wären eine mögliche spätere Ergänzung.
* Stormtrace **ersetzt keine amtlichen Warnungen**.

## Entwicklung
```bash
npm test          # Tests der Analyse (Blitz, Radar, Hagel, Benachrichtigungen, Ecowitt-Parser)
cd worker && npx wrangler dev --test-scheduled   # lokal, Cron auslösen über /__scheduled
```
Struktur: `public/shared/` enthält die reine Analyse-Logik, die Worker, App und Tests gemeinsam nutzen.
