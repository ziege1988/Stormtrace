# Stormtrace einrichten – ganz einfach, Schritt für Schritt

**Dauer:** etwa 30 Minuten, nur einmal. **Kosten:** 0 €.

> 💡 **Handy oder Mac?** Beides geht.
> **Teil A und B** (Schlüssel holen, Server einrichten) sind **am Mac bequemer**: großer Bildschirm, leichteres Kopieren und Einfügen, und die Webseiten sind für Computer gemacht.
> **Teil C und D** (App, Push) **müssen am iPhone** gemacht werden.
> Hast du den Mac griffbereit, mach A und B am Mac und C und D am iPhone. Sonst einfach alles am iPhone.

**Das brauchst du:**
- dein iPhone (iOS 16.4 oder neuer)
- deine Zugangsdaten für **ecowitt.net**
- deine Zugangsdaten für **Cloudflare** (das Konto hast du schon) und **GitHub** (`ziege1988`)

---

## Vorbereitung: eine Notiz für deine Werte

Du sammelst gleich 4 Werte. Schreib sie in eine Notiz, damit nichts verloren geht.

1. Öffne die App **Notizen** und lege eine neue Notiz an.
2. Schreib hinein:
   ```
   ECOWITT_APP_KEY =
   ECOWITT_API_KEY =
   ECOWITT_MAC =
   APP_TOKEN =
   APP-ADRESSE =
   ```
3. Tippe oben auf **⋯** → **Sperren**. So kann niemand die Werte lesen.

**APP_TOKEN** ist ein Passwort, das du dir jetzt selbst ausdenkst. Es schützt deine App.
- Mindestens 16 Zeichen.
- **Nur Buchstaben, Zahlen und Bindestriche**, keine anderen Sonderzeichen.
- So kann es aussehen (nimm aber nicht genau dieses!): `Kiesel-Fagott-Mondlicht-4821`
- Trag es gleich in die Notiz ein.

---

# Teil A – Schlüssel bei Ecowitt holen (ca. 5 min)

Damit darf Stormtrace die Daten deiner Wetterstation lesen.

**A1.** Öffne **Safari** und geh auf **www.ecowitt.net**. Melde dich an.

**A2.** *Nur am iPhone:* Tippe in der Adressleiste auf **„aA“** → **„Desktop-Website anfordern“**.
Sonst fehlen manche Menüs.

**A3.** Tippe oben rechts auf deinen **Benutzernamen** → **„Private Center“** (oder „User Center“).

**A4.** Such den Bereich **„API Key“** → tippe auf **„Create Key“** → gib als Name `stormtrace` ein → bestätigen.
Es erscheint eine lange Zeichenkette. **Kopiere** sie und füge sie in der Notiz hinter `ECOWITT_API_KEY =` ein.

**A5.** Such den Bereich **„Application Key“** → **„Create Key“** → Name `stormtrace` → bestätigen.
**Kopieren** und in der Notiz hinter `ECOWITT_APP_KEY =` einfügen.

**A6.** Jetzt fehlt noch die **MAC-Adresse** deiner Station. Geh auf **„Device List“** (Geräteliste) und tippe auf deine Station.
Dort steht **MAC**, so ähnlich wie `AA:BB:CC:11:22:33`. Übernimm sie in die Notiz hinter `ECOWITT_MAC =`.
**Wichtig:** mit den Doppelpunkten.

> Findest du die MAC dort nicht? Dann in der App **„WS View Plus“**: deine Station → **„More“** → **„Device Info“**.

✅ **Geschafft, wenn** in deiner Notiz die ersten 3 Werte und dein Passwort stehen.

---

# Teil B – Server bei Cloudflare einrichten (ca. 15 min)

Der Server prüft rund um die Uhr alle 2 Minuten die Lage und schickt dir die Warnungen. Die Datenbank dafür ist schon angelegt.

> Bei Cloudflare heißen manche Knöpfe je nach Sprache und Version etwas anders. Die englischen Namen stehen in Klammern.

### B1 – Projekt anlegen

1. Öffne in Safari **dash.cloudflare.com** und melde dich an.
   *Am iPhone:* wieder **„aA“** → **„Desktop-Website anfordern“**.
2. Links im Menü: **„Workers & Pages“** (manchmal unter **„Compute (Workers)“**).
3. Tippe auf **„Erstellen“** (Create).
4. Wähle **„Repository importieren“** (Import a repository) und dann **GitHub**.
5. GitHub öffnet sich und fragt, ob Cloudflare zugreifen darf:
   - Wähle **„Only select repositories“**.
   - Wähle **`ziege1988/stormtrace`**.
   - Tippe auf **„Install & Authorize“**.
6. Zurück bei Cloudflare tippst du auf das Repository **stormtrace**.

### B2 – Einstellungen ausfüllen

Trag genau diese Werte ein. Alles, was hier nicht steht, lässt du so, wie es ist.

| Feld | Was du einträgst |
|---|---|
| **Projektname** (Project name) | `stormtrace` |
| **Build-Befehl** (Build command) | leer lassen |
| **Deploy-Befehl** (Deploy command) | `npx wrangler deploy` |
| **Stammverzeichnis** (Root directory / Path), oft unter „Erweitert“ (Advanced) | `worker` |

7. Tippe auf **„Bereitstellen“** (Deploy).
8. **1–3 Minuten warten.** Am Ende erscheint eine Adresse, ungefähr so:
   `https://stormtrace.DEINNAME.workers.dev`
9. **Kopiere diese Adresse** in deine Notiz hinter `APP-ADRESSE =`.

> ❌ **Roter Fehler beim Bauen?** Prüfe zuerst: Heißt das Projekt genau `stormtrace`, und ist das Stammverzeichnis `worker`?
> Hilft das nicht, öffne das Protokoll (Build log), mach einen Screenshot vom unteren Teil und schick ihn mir.

### B3 – Deine Werte eintragen

1. Öffne im Projekt **stormtrace** die **„Einstellungen“** (Settings).
2. Geh zu **„Variablen und Geheimnisse“** (Variables and Secrets) → **„Hinzufügen“** (Add).
3. Wähle bei **Typ** jedes Mal **„Geheimnis“** (Secret), **nicht** „Text“.
4. Trag die 4 Werte ein, jeweils **Name** und **Wert**:

   | Name (genau so schreiben!) | Wert |
   |---|---|
   | `ECOWITT_APP_KEY` | aus deiner Notiz |
   | `ECOWITT_API_KEY` | aus deiner Notiz |
   | `ECOWITT_MAC` | aus deiner Notiz, mit Doppelpunkten |
   | `APP_TOKEN` | dein ausgedachtes Passwort |

   Tipp: Die Namen am besten **von hier kopieren**. Großbuchstaben und Unterstriche müssen genau stimmen.
5. Tippe auf **„Bereitstellen“** (Deploy) bzw. **„Speichern“** (Save).

✅ **Geschafft, wenn** bei „Variablen und Geheimnisse“ 4 Einträge stehen. Statt der Werte siehst du nur Punkte. Das ist richtig so.

---

# Teil C – App auf dem iPhone einrichten (ca. 5 min)

**Ab hier geht es nur noch am iPhone.**

### C1 – App öffnen

1. Öffne deine **App-Adresse** aus der Notiz in **Safari**.
2. Du siehst eine **Demo** oder eine Meldung wie „Standort unbekannt“. **Das ist richtig so.**

### C2 – Passwort und Ort eintragen

1. Tippe oben rechts auf das Zahnrad **⚙**.
2. Feld **„Server-Adresse“**: **leer lassen**.
3. Feld **„App-Passwort (APP_TOKEN)“**: dein Passwort aus der Notiz einfügen.
4. Den Haken bei **„Demo-Modus“** entfernen.
5. **Standort** (ganz oben im Fenster):
   - Bist du gerade **zu Hause**? Dann tippe auf **„◎ Aktuellen Standort verwenden“** und dann auf **„Erlauben“**.
   - Sonst schreib `Unterleichtersbach` ins Suchfeld, tippe auf **„Suchen“** und dann auf das Ergebnis.
   - Bei **Name** z. B. `Zuhause` eintragen.
6. Ganz unten auf **„Speichern“** tippen.

✅ **Geschafft, wenn** du nach ein paar Sekunden oben deinen Ort siehst und unter **„Aktuell“** echte Werte deiner Station (Temperatur, Wind …).

### C3 – Auf den Home-Bildschirm legen

1. Tippe in Safari auf **Teilen** (Quadrat mit Pfeil nach oben).
2. Wische etwas nach unten und tippe auf **„Zum Home-Bildschirm“**.
3. Name **Stormtrace** → **„Hinzufügen“**.

✅ **Geschafft, wenn** auf deinem Home-Bildschirm ein Stormtrace-Symbol ist.

---

# Teil D – Push-Warnungen auf den Sperrbildschirm (ca. 3 min)

**Ganz wichtig:** Öffne Stormtrace ab jetzt **immer über das Symbol auf dem Home-Bildschirm**, **nicht in Safari**. Nur so erlaubt das iPhone Push-Nachrichten.

1. Schließe Safari. **Öffne Stormtrace über das neue Symbol.**
2. Siehst du wieder die Demo? Dann ⚙ → Passwort nochmal eintragen, Haken bei „Demo-Modus“ weg → **Speichern**.
   (Die App auf dem Home-Bildschirm merkt sich ihre Einstellungen getrennt von Safari. Den Ort musst du nicht nochmal eingeben.)
3. Tippe auf **⚙** → **„🔔 Push auf diesem Gerät aktivieren“**.
4. Das iPhone fragt, ob es Mitteilungen erlauben soll → **„Erlauben“**.
5. Tippe auf **„Test-Push“**.
6. Sperre das iPhone kurz. Auf dem Sperrbildschirm sollte **„⚡ Stormtrace Test“** erscheinen.

**Damit die Warnungen sicher ankommen:**
- Öffne die iPhone-**Einstellungen** → **Mitteilungen** → **Stormtrace** und schalte alles ein: Sperrbildschirm, Mitteilungszentrale, Banner, Töne.
- **Damit dich Warnungen auch nachts erreichen:** **Einstellungen** → **Fokus** → **Schlafen** → **Apps** → **Stormtrace** hinzufügen. Dasselbe bei **Nicht stören**.

✅ **Fertig!** Der Server prüft jetzt alle 2 Minuten die Lage und schickt dir Warnungen, auch wenn das Handy gesperrt und die App geschlossen ist.

---

## Was du jetzt bekommst

| Meldung | Wann |
|---|---|
| ⚡ Gewitterwarnung (Stufe 2–5) | Blitze im Umkreis, Gewitter kommt näher, Unwettergefahr |
| ⏱ „Gewitter in ~X min da“ | kurz bevor das Gewitter dich erreicht |
| 💨 Sturmböe gemessen | deine Station misst 60 km/h oder mehr |
| 📢 / 🔔 / ⚠️ DWD | amtliche DWD-Warnungen und **Vorabinformationen**, jeweils mit Zeitraum. Nur **Gewitter, Sturm, Hagel, Starkregen** |
| ⏰ Erinnerung | etwa 45 min bevor eine angekündigte DWD-Warnung beginnt |
| ✅ Entwarnung | 30 min lang keine Blitze mehr |
| 🌩 Ausblick | morgens zwischen 7 und 10 Uhr, wenn Gewitter möglich sind |

---

## Zum Schluss: kurz an mich melden

Damit ich prüfen kann, ob deine Station richtig gelesen wird:

1. Nimm diese Adresse und ersetze die beiden Teile in GROSSBUCHSTABEN durch deine Werte aus der Notiz:
   ```
   APP-ADRESSE/api/debug/ecowitt?token=APP_TOKEN
   ```
   Beispiel für den Aufbau: `https://stormtrace.beispiel.workers.dev/api/debug/ecowitt?token=Kiesel-Fagott-Mondlicht-4821`
2. Öffne sie in Safari, mach einen **Screenshot** und schick ihn mir. Darin stehen keine Schlüssel.
3. Schick mir außerdem deine **App-Adresse**.

🔒 **Dein Passwort und die Ecowitt-Schlüssel schickst du mir nie.** Die gehören nur zu Cloudflare.

---

## Wenn etwas nicht klappt

| Was du siehst | Was du tust |
|---|---|
| „Standort unbekannt“ | Teil C2 wiederholen. Ohne Passwort lässt sich der Ort nicht speichern |
| „unauthorized“ | In ⚙ das Passwort prüfen. Es muss genau so lauten wie `APP_TOKEN` bei Cloudflare |
| „Ecowitt … 40000“ oder „40010“ | Ein Ecowitt-Wert ist falsch. MAC mit Doppelpunkten? Teil A prüfen und bei Cloudflare neu eintragen (B3) |
| „Push wird nicht unterstützt“ | Die App ist in **Safari** geöffnet statt über das Home-Symbol. Oder iOS ist zu alt: Einstellungen → Allgemein → Info, nötig ist mindestens 16.4 |
| Test-Push kommt nicht | Einstellungen → Mitteilungen → Stormtrace erlaubt? Ist ein Fokus aktiv? In ⚙ nochmal „Push aktivieren“ tippen |
| Radar ist leer | Bei trockenem Wetter ist das normal |
| Irgendetwas anderes | Screenshot an mich |

---

## Optional, später

Nichts davon ist nötig, damit Stormtrace funktioniert. Sag Bescheid, dann führe ich dich durch.

**Am Mac (Safari, ab macOS Sonoma):**
- **Als App ins Dock:** App-Adresse öffnen → Menü **Ablage → „Zum Dock hinzufügen“**.
- **Push am Mac:** die Dock-App öffnen → ⚙ → **„Push auf diesem Gerät aktivieren“**.
- **Rundes Radar-Widget auf dem Schreibtisch:** mit dem kostenlosen Programm [Übersicht](https://tracesof.net/uebersicht/) in drei Größen: [klein](../widgets/uebersicht/stormtrace-radar-klein.jsx), [mittel](../widgets/uebersicht/stormtrace-radar-mittel.jsx), [groß](../widgets/uebersicht/stormtrace-radar-gross.jsx). Es zeigt nur das Radar und die aktuelle Warnung. Ein Klick darauf öffnet die App.
  Springt das Widget nach einem Neustart auf einen anderen Bildschirm: In der Widget-Datei `BILDSCHIRM = 'anzeigen'` eintragen und speichern. Jeder Bildschirm zeigt dann seine Größe. Die Größe deines Wunsch-Bildschirms eintragen, z. B. `BILDSCHIRM = '2560x1440'`, und in Übersicht beim Widget „All Displays“ wählen.

**iPhone-Widget (Home- und Sperrbildschirm):** mit der App **Scriptable** und [`widgets/scriptable/Stormtrace.js`](../widgets/scriptable/Stormtrace.js).

**Tablet-Ansicht für Home Assistant (z. B. Fire HD 10 im Querformat):** ein eigenes Dashboard ohne Push.
Links stehen die Werte deiner Station mit Verlaufsgrafiken (6, 24 oder 48 Stunden), rechts das Radar und die Gewitterdaten.
Die Handy- und PC-Ansicht ändert sich dadurch nicht. So richtest du es ein:

1. In Home Assistant ein neues Dashboard oder eine neue Ansicht anlegen. Als Ansichtstyp **„Panel (einzelne Karte)“** wählen, damit die Karte den ganzen Bildschirm nutzt.
2. Eine Karte **„Webseite“** hinzufügen und auf **„Code-Editor“** umschalten. Dort einfügen:
   ```yaml
   type: iframe
   url: https://DEINE-APP-ADRESSE/?tablet=1
   aspect_ratio: 62%
   ```
3. Speichern und das Tablet ins Querformat drehen. Beim ersten Öffnen fragt die Ansicht nach dem App-Passwort und merkt es sich auf dem Tablet.

Zusätze für die Adresse: `&hours=48` (Verlauf startet mit 48 h), `&sweep=1` (umlaufender Radarstrahl; ist auf dem Tablet zum Stromsparen aus).
`aspect_ratio` so anpassen, dass die Ansicht genau bis zum unteren Rand reicht (Fire HD 10 meist 54–60 %).

**Einstellungen, die ich für dich ändern kann** (sag mir einfach, was du möchtest):

| Einstellung | Jetzt | Möglich |
|---|---|---|
| Ab wann Push | ab Stufe 2 (Blitze im 40-km-Umkreis) | erst ab Stufe 3 (Gewitter in der Nähe) |
| Nachtruhe | aus | z. B. 23–6 Uhr: nachts nur dringende Warnungen |
| DWD-Warnungen | nur Gewitter, Sturm, Hagel, Starkregen | alle, also auch Frost, Glätte, Nebel, Hitze |
| Archiv | ab Stufe 3 | ab einer anderen Stufe |
| Zweiter Push-Weg | – | zusätzlich über die App ntfy |

---

## Kosten

Alles läuft in den kostenlosen Tarifen. Stormtrace nutzt davon nur einen kleinen Teil:

| Dienst | Gratis-Grenze | Stormtrace braucht etwa |
|---|---|---|
| Cloudflare Worker | 100 000 Aufrufe pro Tag | 1 000–3 000 |
| Cloudflare-Datenbank | 5 GB | ca. 5 MB pro Jahr |
| Web Push | kostenlos | – |
| Wetterdaten (DWD über Bright Sky, Open-Meteo) | frei für private Nutzung | – |
