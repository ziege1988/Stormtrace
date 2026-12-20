#!/bin/bash
# <xbar.title>Stormtrace</xbar.title>
# <xbar.desc>Gewitterstatus in der Mac-Menüleiste</xbar.desc>
# <xbar.dependencies>curl, python3</xbar.dependencies>
#
# Kostenlos mit SwiftBar (https://swiftbar.app) oder xbar. Datei in den Plugin-Ordner legen,
# ausführbar machen (chmod +x stormtrace.1m.sh). "1m" = Aktualisierung jede Minute.

BASE="https://stormtrace.DEIN-NAME.workers.dev"
TOKEN=""

read -r -d '' PY <<'PYEOF'
import json, os, sys, time
BASE = os.environ.get('BASE', '')
try:
    s = json.load(sys.stdin)
    L, S = s['lightning'], s['station']
except Exception:
    print('⚡ –'); print('---'); print('Keine Verbindung zum Server'); sys.exit()
colors = ['#2e7d32', '#9e9d24', '#f9a825', '#ef6c00', '#c62828', '#6a1b9a']
d = L.get('nearest10Km') or L.get('nearestKm')
eta = s.get('eta')
title = '⚡ %s km' % d if L['active'] else '⚡'
if eta and eta['minutes'] <= 120:
    title += ' · %s′' % eta['minutes']
print('%s | color=%s' % (title, colors[s['level']]) if s['level'] >= 2 else title)
print('---')
print('%s %s (Index %s) | size=14' % (s['emoji'], s['levelName'], s['score']))
print(s['headline'])
print('---')
if L['active']:
    print('Blitze: %s in 10 min · %s/min · %s' % (L['strikes10'], L['ratePerMin'], L['trend']))
    print('Bewegung: %s %s km/h' % (L['approach']['state'], abs(L['approach']['speedKmh'] or 0)))
if eta:
    print('Ankunft: %s (%s)' % (time.strftime('%H:%M', time.localtime(eta['at'] / 1000)), eta['source']))
print('Hagel: %s' % s['hail']['label'])
print('Böen: %s (bis %s km/h)' % (s['gust']['label'], s['gust']['expectedKmh']))
print('Station: %s °C · %s hPa · Regen %s mm/h' % (S['tempC'], S['pressHpa'], S['rainRate']))
for a in s.get('alerts', []):
    print('DWD: %s | color=#ff5252' % a['headline'])
print('---')
print('Stormtrace öffnen | href=%s' % BASE)
PYEOF

curl -s -m 10 -H "x-stormtrace-token: $TOKEN" "$BASE/api/status" | BASE="$BASE" /usr/bin/python3 -c "$PY"
