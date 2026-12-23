// Stormtrace – Radar mit Warnung als Mac-Schreibtisch-Widget, Größe: mittel (320 px)
// Benötigt das kostenlose Programm „Übersicht“: https://tracesof.net/uebersicht/
// 1) Unten BASE (deine App-Adresse) und TOKEN (dein App-Passwort) eintragen und speichern.
// 2) Datei in den Widget-Ordner legen (Menüleiste → Übersicht-Symbol → „Open Widgets Folder“).
// Klick auf das Radar öffnet die Stormtrace-App (Dock-App „Stormtrace“, sonst den Browser).
// Es gibt die Größen klein (220), mittel (320) und groß (460). Mehrere gleichzeitig sind möglich.
import { run } from 'uebersicht';

const BASE = 'https://stormtrace.DEIN-NAME.workers.dev'; // deine App-Adresse
const TOKEN = '';   // dein App-Passwort (APP_TOKEN)
const RANGE = 50;   // Radarradius: 25, 50 oder 100 km
const SIZE = 320;   // Durchmesser in Pixeln
const SWEEP = 1;    // 0 = umlaufender Strahl aus
// Position auf dem Schreibtisch (z. B. "top: 40px; left: 40px;")
const POSITION = 'bottom: 40px; right: 40px;';

export const refreshFrequency = false; // die Seite aktualisiert sich selbst jede Minute
const H = SIZE + 46;
export const className = `${POSITION} width: ${SIZE}px; height: ${H}px; filter: drop-shadow(0 8px 24px rgba(0,0,0,.45));`;

const url = `${BASE}/?widget=1&range=${RANGE}&sweep=${SWEEP}${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`;
const openApp = () => run(`open -a "Stormtrace" 2>/dev/null || open "${BASE}"`);

export const render = () => (
  <div style={{ position: 'relative', width: SIZE, height: H }}>
    <iframe src={url} style={{ width: SIZE, height: H, border: 0, background: 'transparent' }} allowTransparency="true" />
    <div onClick={openApp} title="Stormtrace öffnen" style={{ position: 'absolute', inset: 0, cursor: 'pointer' }} />
  </div>
);
