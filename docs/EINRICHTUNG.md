# Stormtrace einrichten – Schritt für Schritt (alles am Handy)

**Dauer:** ca. 30–40 Minuten, einmalig. **Kosten:** 0 €.
Du brauchst: dein iPhone, die Zugangsdaten zu ecowitt.net, dein GitHub-Konto (`ziege1988`) und ein Cloudflare-Konto (wird in Schritt 3 angelegt).

> Hinweis: Die Menünamen bei Cloudflare und Ecowitt ändern sich gelegentlich. Wenn ein Begriff nicht genau so heißt, suche nach dem sinngemäßen Eintrag. Englische Namen stehen in Klammern.

**Überblick**

| Schritt | Was | Wo |
|---|---|---|
| 1 | Ecowitt-Schlüssel erzeugen | Safari → ecowitt.net |
| 2 | Optional: ntfy als zweiter Push-Weg | App Store |
| 3 | Worker mit GitHub verbinden | Safari → dash.cloudflare.com |
| 4 | Geheimnisse eintragen | Cloudflare-Dashboard |
| 5 | App öffnen, Passwort und Standort setzen | Safari |
| 6 | Prüfen | Safari |
| 7 | Home-Bildschirm, **Push aktivieren**, Widget | iPhone |
| 8 | Optional: Mac | Safari am Mac |

Leg dir für die Werte aus den Schritten 1–4 eine **gesperrte Notiz** an (Notizen-App → Notiz sperren). Du brauchst sie mehrfach.

---

## Schritt 1 – Ecowitt-Schlüssel erzeugen (ca. 5 min)

1. Safari öffnen → **www.ecowitt.net** → anmelden.
2. Unten in der Adressleiste auf **„aA“** tippen → **„Desktop-Website anfordern“**. Damit siehst du alle Menüs.
3. Oben rechts auf deinen **Benutzernamen** → **„Private Center“** (Benutzerzentrum).
4. Abschnitt **API Key** → **„Create Key“** → Name `stormtrace` → bestätigen.
   Den angezeigten Schlüssel (lange Zeichenkette) **kopieren** und in die Notiz einfügen als `ECOWITT_API_KEY`.
5. Abschnitt **Application Key** → **„Create Key“** → Name `stormtrace` → kopieren → Notiz: `ECOWITT_APP_KEY`.
6. **MAC-Adresse:** Menü **„Device List“** (Geräteliste) → dein Gateway/Display → MAC steht dort im Format `AA:BB:CC:DD:EE:FF`.
   Alternativ in der App **WS View Plus** → Gerät → *More* / *Device Info*. Notiz: `ECOWITT_MAC`.

**Kurztest (optional):** Diese Adresse in Safari öffnen und die drei Werte einsetzen:
```
https://api.ecowitt.net/api/v3/device/real_time?application_key=APPKEY&api_key=APIKEY&mac=MAC&call_back=all
```
Erscheint `"code":0` und weiter unten `"lightning"`, ist alles richtig.

---

## Schritt 2 – Optional: ntfy als zweiter Push-Weg (ca. 3 min)

> **Standard ist Web Push direkt aus der Stormtrace-App** (Schritt 7). Dafür brauchst du keine weitere App und kein Geheimnis.
> ntfy ist nur nötig, wenn du Warnungen zusätzlich über eine zweite App bekommen möchtest. Diesen Schritt kannst du überspringen.


1. App **„ntfy“** aus dem App Store laden (Entwickler: Philipp Heckel, kostenlos).
2. Mitteilungen erlauben, wenn die App fragt.
3. Unten **„+“** → **Thema abonnieren** (Subscribe to topic).
4. Als Thema einen **langen, zufälligen Namen** eintragen, z. B. `stormtrace-` gefolgt von 3 zufälligen Wörtern und einer Zahl:
   `stormtrace-kiesel-fagott-mondlicht-4821`. Wer den Namen kennt, kann mitlesen. Er sollte also nicht erratbar sein.
   Server: **ntfy.sh** (Standard). → **Abonnieren**.
5. Thema in die Notiz: `NTFY_TOPIC`.

**Tipp für dringende Warnungen:** Einstellungen → Mitteilungen → ntfy → **„Zeitkritische Mitteilungen“** aktivieren.
Bei einem **Fokus** (z. B. „Schlafen“) ntfy als erlaubte App hinzufügen, wenn nachts Unwetterwarnungen durchkommen sollen.
In Stormtrace kannst du zusätzlich eine Ruhezeit setzen. Dann kommen nachts nur Warnungen der Priorität 4–5.

---

## Schritt 3 – Worker bei Cloudflare mit GitHub verbinden (ca. 10 min)

Die Datenbank `stormtrace` ist bereits angelegt. Hier verbindest du nur noch den Code.

1. Safari → **dash.cloudflare.com** → mit deinem bestehenden Cloudflare-Konto anmelden. Desktop-Website anfordern wie oben.
2. Links im Menü **„Compute (Workers)“** bzw. **„Workers & Pages“** → **„Erstellen“** (Create).
3. **„Repository importieren“** / **„Mit Git verbinden“** (Import a repository / Connect to Git) → **GitHub** wählen.
4. Beim ersten Mal fragt GitHub nach einer Freigabe für die **Cloudflare-App**.
   **„Only select repositories“** → `ziege1988/stormtrace` → **Install & Authorize**.
5. Zurück bei Cloudflare das Repository **stormtrace** auswählen und die Einstellungen setzen:

   | Feld | Wert |
   |---|---|
   | Projektname (Project name) | `stormtrace` (muss genau so heißen, wie in `wrangler.toml`) |
   | Branch | `claude/cool-galileo-l3k013` (Standard-Branch des Repos) |
   | Build-Befehl (Build command) | leer lassen |
   | Deploy-Befehl (Deploy command) | `npx wrangler deploy` |
   | Stammverzeichnis (Root directory / Path) | `worker` |

6. **„Speichern und bereitstellen“** (Save and Deploy). Der erste Build dauert 1–3 Minuten.
   Am Ende erscheint die Adresse, z. B. `https://stormtrace.DEINNAME.workers.dev`. Notiz: `WORKER_URL`.

Wenn der Build fehlschlägt: Build-Protokoll öffnen, die letzten ~20 Zeilen kopieren und mir schicken.

---

## Schritt 4 – Geheimnisse eintragen (ca. 5 min)

Im Cloudflare-Dashboard: **Workers & Pages → stormtrace → Einstellungen (Settings) → Variablen und Geheimnisse (Variables and Secrets) → Hinzufügen (Add)**.
Bei jedem Eintrag als Typ **„Geheimnis“ (Secret)** wählen, **nicht** „Text“.

| Name | Wert |
|---|---|
| `ECOWITT_APP_KEY` | aus Schritt 1 |
| `ECOWITT_API_KEY` | aus Schritt 1 |
| `ECOWITT_MAC` | aus Schritt 1, mit Doppelpunkten |
| `NTFY_TOPIC` | nur falls du Schritt 2 gemacht hast, sonst weglassen |
| `APP_TOKEN` | ein selbst gewähltes Passwort (mind. 16 Zeichen). Schützt App, Daten und Standort |

→ **„Bereitstellen“ (Deploy)**. Damit werden die Werte aktiv.

Die Namen müssen exakt so geschrieben werden, inklusive Großbuchstaben und Unterstrich.

---

## Schritt 5 – App öffnen, Passwort und Standort setzen (ca. 3 min)

1. `WORKER_URL` in Safari öffnen. Zuerst erscheint eine Fehlermeldung „Standort unbekannt“. Das ist richtig so.
2. Oben rechts **⚙** → bei **App-Passwort** dein `APP_TOKEN` eintragen.
3. **Demo-Modus** ausschalten.
4. **Standort:** Zu Hause auf **„◎ Aktuellen Standort verwenden“** tippen und den Standortzugriff erlauben.
   Oder Ort suchen (`Unterleichtersbach`) und im Ergebnis antippen. Name z. B. „Zuhause“.
5. **Speichern.** Nach wenigen Sekunden erscheinen deine echten Daten.

---

## Schritt 6 – Prüfen (ca. 3 min)

1. Den Test-Push machst du in Schritt 7, nachdem Push aktiviert ist.
2. Stationsdaten prüfen: in Safari öffnen (Passwort einsetzen):
   `WORKER_URL/api/debug/ecowitt?token=DEIN_APP_TOKEN`
   Dort steht unter `normalized` z. B. `tempC`, `gustKmh`, `strikeDistKm`, `strikeCount`.
   **Bitte schick mir diesen Ausschnitt** (ohne Schlüssel – die werden dort ohnehin nicht angezeigt). Damit gleiche ich die Feldnamen ab.
3. Im Reiter **Live** steht bei „Aktuell · Station“ rechts „vor X min“. Werte bis 3 min alt sind normal.
4. Nach ca. 2 Minuten aktualisiert sich alles automatisch. Der Worker läuft rund um die Uhr, auch wenn die App geschlossen ist.

---

## Schritt 7 – Auf den Home-Bildschirm und Widget (ca. 5 min)

**App-Symbol:** In Safari auf der Stormtrace-Seite → **Teilen** (Quadrat mit Pfeil) → **„Zum Home-Bildschirm“** → Hinzufügen.
Ab dann startet Stormtrace wie eine normale App im Vollbild.

**Push auf den Sperrbildschirm aktivieren (Web Push):**
1. Stormtrace **über das neue Symbol auf dem Home-Bildschirm** öffnen, nicht in Safari. Unter iOS funktioniert Web Push nur so (ab iOS 16.4).
2. **⚙ → „🔔 Push auf diesem Gerät aktivieren“** → bei der Frage **„Erlauben“**.
3. **⚙ → „Test-Push“** → auf dem Sperrbildschirm erscheint „⚡ Stormtrace Test“.
4. iPhone-**Einstellungen → Mitteilungen → Stormtrace**: Sperrbildschirm, Mitteilungszentrale, Banner und Töne einschalten.
5. Bei einem **Fokus** (z. B. „Schlafen“, „Nicht stören“) Stormtrace als erlaubte App hinzufügen, wenn nachts Unwetterwarnungen durchkommen sollen.

Die Warnungen verschickt der Server alle 2 Minuten von selbst, auch wenn die App geschlossen ist.

**Widget (Home-/Sperrbildschirm):**
1. App **„Scriptable“** aus dem App Store laden (kostenlos).
2. In Scriptable **„+“** → den Inhalt von [`widgets/scriptable/Stormtrace.js`](../widgets/scriptable/Stormtrace.js) einfügen.
   Am einfachsten öffnest du die Datei auf github.com, tippst auf **„Raw“**, markierst alles und kopierst es.
3. Oben im Skript ersetzen: `BASE = '…'` → deine `WORKER_URL`; `TOKEN = '…'` → dein `APP_TOKEN`. Oben den Namen „Stormtrace“ vergeben.
4. Home-Bildschirm lange drücken → **„+“** → **Scriptable** → Größe wählen → Widget lange drücken → **„Widget bearbeiten“** → Script: **Stormtrace**.
5. Sperrbildschirm: Sperrbildschirm lange drücken → **Anpassen** → Widgets → Scriptable → Stormtrace.

---

## Schritt 8 – Optional: Mac

* **Als App:** Safari → `WORKER_URL` → Menü **Ablage → „Zum Dock hinzufügen“** (ab macOS Sonoma). Name: **Stormtrace**.
* **Push am Mac:** die Dock-App öffnen → **⚙ → „Push auf diesem Gerät aktivieren“** → Erlauben. Dann bekommt auch der Mac die Warnungen.
* **Radar-Widget auf dem Schreibtisch (Klick öffnet die App):**
  1. [Übersicht](https://tracesof.net/uebersicht/) installieren (kostenlos).
  2. Menüleiste → Übersicht-Symbol → **„Open Widgets Folder“**.
  3. Die Datei [`widgets/uebersicht/stormtrace-radar.jsx`](../widgets/uebersicht/stormtrace-radar.jsx) dort ablegen und oben `BASE` (deine `WORKER_URL`) und `TOKEN` (dein `APP_TOKEN`) eintragen. Optional: `RANGE`, `SIZE`, `SWEEP`.
  4. Das runde Sonar-Radar erscheint auf dem Schreibtisch. Ein Klick öffnet die Dock-App „Stormtrace“, ohne Dock-App den Browser.
  Das Text-Widget [`stormtrace.jsx`](../widgets/uebersicht/stormtrace.jsx) zeigt die wichtigsten Werte ohne Karte.
* **Widget auf dem Schreibtisch:** Ab macOS Sonoma erscheinen iPhone-Widgets am Mac. Schreibtisch rechtsklicken → **„Widgets bearbeiten“** → iPhone-Widgets → Scriptable/Stormtrace.
  Voraussetzung: Mac und iPhone haben dieselbe Apple-ID, und das iPhone ist in der Nähe oder im selben WLAN.
* **Menüleiste:** [SwiftBar](https://swiftbar.app) installieren → Datei [`widgets/swiftbar/stormtrace.1m.sh`](../widgets/swiftbar/stormtrace.1m.sh) in den Plugin-Ordner legen → `BASE` und `TOKEN` darin eintragen.

---

## Einstellungen, die du später ändern kannst

Diese Werte stehen in `worker/wrangler.toml` (Abschnitt `[vars]`). Sag mir einfach Bescheid, dann ändere ich sie:

| Variable | Standard | Bedeutung |
|---|---|---|
| `MIN_NOTIFY_LEVEL` | `2` | Push ab Stufe 2 (Blitze ≤ 40 km). `3` = erst bei Gewitter in der Nähe |
| `QUIET_HOURS` | leer | z. B. `23-6`: nachts nur Priorität 4–5 |
| `ARCHIVE_MIN_LEVEL` | `3` | Ab welcher Spitzenstufe ein Gewitter ins Archiv kommt |
| `APP_URL` | leer | Deine `WORKER_URL`: Ein Tipp auf die Push-Nachricht öffnet dann die App |

---

## Fehlerbehebung

| Problem | Ursache / Lösung |
|---|---|
| „Standort unbekannt“ | Schritt 5: Standort in ⚙ setzen (nur mit gesetztem `APP_TOKEN` möglich) |
| „unauthorized“ | App-Passwort in ⚙ stimmt nicht mit `APP_TOKEN` überein |
| „Ecowitt-API: … code 40000/40010“ | Schlüssel oder MAC falsch – Schritt 1 prüfen, MAC mit Doppelpunkten |
| Keine Push-Nachricht | App vom Home-Bildschirm geöffnet (nicht Safari)? In ⚙ „Push aktivieren“ erneut tippen. Einstellungen → Mitteilungen → Stormtrace erlaubt? Fokus aktiv? |
| „Push wird nicht unterstützt“ am iPhone | iOS 16.4 oder neuer nötig, und die App muss vom Home-Bildschirm gestartet sein |
| Radar leer | Bei trockenem Wetter normal. Das DWD-Radar deckt Deutschland und die Randgebiete ab |
| Build schlägt fehl | Projektname muss `stormtrace` sein, Stammverzeichnis `worker`. Protokoll an mich schicken |
| Fehlermeldung „CPU exceeded“ im Worker-Log | `RADAR_IN_WORKER` auf `false` setzen; das Radar in der App funktioniert weiter |

---

## Was im Gratis-Tarif drin ist

| Dienst | Gratis-Grenze | Stormtrace braucht etwa |
|---|---|---|
| Cloudflare Workers | 100 000 Aufrufe/Tag | ~1 000–3 000 |
| Cloudflare D1 | 5 GB, 100 000 Schreibvorgänge/Tag | ~5 MB/Jahr, ~3 000 Schreibvorgänge |
| Web Push (Apple/Google/Mozilla) | kostenlos, ohne Konto | selten > 20 Meldungen/Tag |
| ntfy.sh (optional) | 250 Nachrichten/Tag | selten > 20 |
| Open-Meteo, Bright Sky | frei für nicht-kommerzielle Nutzung | ~50–300 Abrufe/Tag |
