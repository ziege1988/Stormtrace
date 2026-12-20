# Ecowitt-Zugang einrichten (vom Handy aus)

Stormtrace liest deine Station über die **offizielle Ecowitt-Cloud-API v3**. Dafür brauchst du drei Werte.
Die Schlüssel sind kostenlos.

## 1. Application Key und API Key erstellen
1. Am Handy im Browser **www.ecowitt.net** öffnen und anmelden (gleiches Konto wie in der App *WS View Plus* bzw. *Ecowitt*).
   Tipp: In Safari „Desktop-Website anfordern“ (Symbol „aA“), damit das Menü vollständig ist.
2. Oben rechts auf dein **Profil/Benutzername** tippen → **Private Center** (bzw. *Benutzerzentrum*).
3. Bereich **API Key** → **Create Key** → Namen vergeben (z. B. `stormtrace`) → kopieren.
4. Bereich **Application Key** → **Create Key** → kopieren.
5. Beide Schlüssel in einer Notiz speichern. **Nicht öffentlich teilen.**

## 2. MAC-Adresse der Station
* In der App **WS View Plus** → Geräteliste → dein Gateway/Display → *Device Info* / *More* → **MAC** (Format `AA:BB:CC:DD:EE:FF`).
* Oder auf ecowitt.net → **Device List**: Die MAC-Adresse steht beim Gerät.

## 3. Prüfen
Gib im Browser diese Adresse ein und setze deine drei Werte ein:
```
https://api.ecowitt.net/api/v3/device/real_time?application_key=APPKEY&api_key=APIKEY&mac=MAC&call_back=all&temp_unitid=1&pressure_unitid=3&wind_speed_unitid=7&rainfall_unitid=12
```
Antwortet die Seite mit `"code":0` und Messwerten, stimmen die Daten. Achte darauf, dass ein Block **`lightning`** enthalten ist.

## 4. Hinweise
* Die Freigabe-Seite `ecowitt.net/home/index?id=…` ist **nur eine Ansicht** im Browser. Sie hat keine stabile Schnittstelle.
  Für eine zuverlässige App ist die API der richtige Weg.
* Die Schlüssel landen später nur als verschlüsselte **Cloudflare-Secrets** im Worker. In der App und den Widgets stehen sie nicht.
