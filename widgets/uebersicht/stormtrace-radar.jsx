// Stormtrace – Sonar-Radar als Mac-Schreibtisch-Widget (Übersicht, kostenlos: https://tracesof.net/uebersicht/)
// 1) BASE und TOKEN eintragen  2) Datei in den Übersicht-Widget-Ordner kopieren (Menüleiste → Übersicht → Open Widgets Folder)
// Klick auf das Radar öffnet die Stormtrace-App: zuerst die Dock-App (Safari → Ablage → „Zum Dock hinzufügen“), sonst den Browser.
import { run } from 'uebersicht';

const BASE = 'https://stormtrace.DEIN-NAME.workers.dev';
const TOKEN = '';          // App-Passwort (APP_TOKEN)
const RANGE = 50;          // 25, 50 oder 100 km
const SIZE = 360;          // Durchmesser in Pixeln
const SWEEP = 1;           // 0 = Sweep-Animation aus (spart etwas Rechenleistung)

export const refreshFrequency = false; // die Seite aktualisiert sich selbst jede Minute

export const className = `
  bottom: 40px; right: 40px; width: ${SIZE}px; height: ${SIZE + 22}px;
  filter: drop-shadow(0 8px 24px rgba(0,0,0,.45));
`;

const url = `${BASE}/?widget=1&range=${RANGE}&sweep=${SWEEP}${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`;
const openApp = () => run(`open -a "Stormtrace" 2>/dev/null || open "${BASE}"`);

export const render = () => (
  <div style={{ position: 'relative', width: SIZE, height: SIZE + 22 }}>
    <iframe src={url} style={{ width: SIZE, height: SIZE + 22, border: 0, background: 'transparent' }} allowTransparency="true" />
    <div onClick={openApp} title="Stormtrace öffnen" style={{ position: 'absolute', inset: 0, cursor: 'pointer' }} />
  </div>
);
