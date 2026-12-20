// Stormtrace-Desktop-Widget für Übersicht (kostenlos: https://tracesof.net/uebersicht/)
// Datei in den Übersicht-Widget-Ordner kopieren, BASE/TOKEN eintragen.

const BASE = 'https://stormtrace.DEIN-NAME.workers.dev';
const TOKEN = '';

export const command = `curl -s -m 10 -H "x-stormtrace-token: ${TOKEN}" ${BASE}/api/status`;
export const refreshFrequency = 60 * 1000;

export const className = `
  top: 40px; right: 40px; width: 300px;
  font-family: -apple-system, sans-serif; color: #e8ecf6;
  background: rgba(11,16,32,.78); border-radius: 18px; padding: 14px 16px;
  backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 10px 30px rgba(0,0,0,.35);
`;

const hhmm = (ms) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

export const render = ({ output, error }) => {
  let s; try { s = JSON.parse(output); } catch { return <div>⚡ Stormtrace – keine Verbindung</div>; }
  const L = s.lightning;
  const Cell = ({ k, v }) => (<div style={{ flex: 1 }}><div style={{ fontSize: 10, color: '#8b95b2' }}>{k}</div><div style={{ fontSize: 16, fontWeight: 700 }}>{v}</div></div>);
  return (
    <div style={{ borderLeft: `4px solid ${s.color}`, paddingLeft: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div style={{ fontSize: 16, fontWeight: 800 }}>{s.emoji} {s.levelName}</div>
        <div style={{ color: '#ffd23f', fontWeight: 800 }}>{s.score}</div>
      </div>
      <div style={{ fontSize: 12, margin: '4px 0 10px' }}>{s.headline}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <Cell k="Blitz" v={L.active ? `${L.nearest10Km ?? L.nearestKm} km` : '–'} />
        <Cell k="Rate" v={L.active ? `${L.ratePerMin}/min` : '–'} />
        <Cell k="Ankunft" v={s.eta && s.eta.minutes <= 180 ? hhmm(s.eta.at) : '–'} />
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <Cell k="Böen" v={s.gust.expectedKmh ? `${s.gust.expectedKmh} km/h` : '–'} />
        <Cell k="Hagel" v={s.hail.maxCm >= 1 ? `≤ ${s.hail.maxCm} cm` : '–'} />
        <Cell k="Temp" v={`${s.station.tempC ?? '–'} °C`} />
      </div>
      <div style={{ fontSize: 10, color: '#8b95b2', marginTop: 8 }}>Stand {hhmm(s.updated)}</div>
    </div>
  );
};
