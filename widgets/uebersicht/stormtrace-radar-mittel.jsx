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
// Fester Bildschirm (Übersicht vergisst seine Bildschirm-Zuordnung manchmal nach Neustart/Ruhezustand):
//   ''          = wie in Übersicht eingestellt
//   'anzeigen'  = zeigt auf jedem Bildschirm dessen Größe an (einmal zum Ablesen)
//   '2560x1440' = nur auf dem Bildschirm mit dieser Größe anzeigen (in Übersicht dafür „All Displays“ wählen)
//   '1920x1050@1920,0' = Größe und Position – für zwei Bildschirme mit gleicher Größe (Werte aus „anzeigen“ übernehmen)
const BILDSCHIRM = '';
// Position auf dem Schreibtisch (z. B. "top: 40px; left: 40px;")
const POSITION = 'bottom: 40px; right: 40px;';

export const refreshFrequency = false; // die Seite aktualisiert sich selbst jede Minute
const H = SIZE + 46;
export const className = `${POSITION} filter: drop-shadow(0 8px 24px rgba(0,0,0,.45));`;

const url = `${BASE}/?widget=1&range=${RANGE}&sweep=${SWEEP}${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`;
const openApp = () => run(`open -a "Stormtrace" 2>/dev/null || open "${BASE}"`);

// Größe und Position des Bildschirms, auf dem diese Widget-Kopie gerade läuft (Übersicht rendert je Bildschirm einzeln)
const screenId = () => `${window.innerWidth}x${window.innerHeight}@${window.screenX},${window.screenY}`;
const onWantedScreen = () => {
  const m = /^(\d+)\s*[x×]\s*(\d+)(?:\s*@\s*(-?\d+)\s*,\s*(-?\d+))?$/.exec(BILDSCHIRM.trim());
  if (!m) return true;
  // Breite exakt, Höhe mit Spielraum (Menüleiste/Dock); Position (falls angegeben) mit kleinem Spielraum
  const size = Math.abs(window.innerWidth - +m[1]) <= 2 && Math.abs(window.innerHeight - +m[2]) <= 80;
  const pos = m[3] == null || (Math.abs(window.screenX - +m[3]) <= 40 && Math.abs(window.screenY - +m[4]) <= 80);
  return size && pos;
};

export const render = () => BILDSCHIRM.trim() === 'anzeigen' ? (
  <div style={{ font: '600 16px -apple-system, sans-serif', color: '#fff', background: 'rgba(0,0,0,.75)', padding: '10px 14px', borderRadius: 8 }}>
    Dieser Bildschirm: <span style={{ whiteSpace: 'nowrap' }}>{screenId()}</span>
  </div>
) : !onWantedScreen() ? null : (
  <div style={{ position: 'relative', width: SIZE, height: H }}>
    <iframe src={url} style={{ width: SIZE, height: H, border: 0, background: 'transparent' }} allowTransparency="true" />
    <div onClick={openApp} title="Stormtrace öffnen" style={{ position: 'absolute', inset: 0, cursor: 'pointer' }} />
  </div>
);
