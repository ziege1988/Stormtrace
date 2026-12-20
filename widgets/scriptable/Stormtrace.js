// Stormtrace-Widget für die kostenlose iOS-App "Scriptable".
// Funktioniert auf Home- und Sperrbildschirm des iPhones – und über "iPhone-Widgets"
// (macOS Sonoma oder neuer) auch direkt auf dem Mac-Schreibtisch.
//
// Einrichtung: Scriptable installieren -> neues Skript -> diesen Inhalt einfügen ->
// BASE und TOKEN eintragen -> Widget "Scriptable" hinzufügen -> Skript "Stormtrace" wählen.

const BASE = 'https://stormtrace.DEIN-NAME.workers.dev'; // Adresse deines Workers
const TOKEN = '';                                         // APP_TOKEN (falls gesetzt)

const req = new Request(`${BASE}/api/status`);
if (TOKEN) req.headers = { 'x-stormtrace-token': TOKEN };
let s;
try { s = await req.loadJSON(); } catch (e) { s = null; }

const fam = config.widgetFamily || 'medium';
const w = new ListWidget();
w.url = BASE;
w.refreshAfterDate = new Date(Date.now() + 5 * 60000);
const bg = new LinearGradient();
bg.colors = [new Color('#0b1020'), new Color(s ? s.color : '#333333', 0.55)];
bg.locations = [0.35, 1];
w.backgroundGradient = bg;

const txt = (stack, t, size, color = '#e8ecf6', bold = false) => {
  const x = stack.addText(String(t)); x.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size); x.textColor = new Color(color); x.lineLimit = 2; return x;
};
const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

if (!s) {
  txt(w, '⚡ Stormtrace', 14, '#ffd23f', true); txt(w, 'Keine Verbindung', 12, '#8b95b2');
} else if (fam === 'accessoryRectangular' || fam === 'accessoryInline' || fam === 'accessoryCircular') {
  // Sperrbildschirm
  const L = s.lightning;
  if (fam === 'accessoryCircular') { txt(w, L.active ? `⚡${L.nearest10Km ?? L.nearestKm}` : '⚡–', 14, '#ffffff', true); txt(w, `St.${s.level}`, 10); }
  else { txt(w, `${s.emoji} ${s.levelName}`, 13, '#ffffff', true); txt(w, s.headline, 11); }
} else {
  const L = s.lightning;
  const head = w.addStack(); head.centerAlignContent();
  txt(head, `${s.emoji} ${s.levelName}`, fam === 'small' ? 13 : 15, '#ffffff', true);
  head.addSpacer(); txt(head, `${s.score}`, 15, '#ffd23f', true);
  w.addSpacer(4);
  txt(w, s.headline, 12);
  w.addSpacer(6);
  const row = w.addStack(); row.spacing = 12;
  const col = (title, val) => { const c = row.addStack(); c.layoutVertically(); txt(c, title, 9, '#8b95b2'); txt(c, val, 14, '#ffffff', true); };
  col('Blitz', L.active ? `${L.nearest10Km ?? L.nearestKm} km` : '–');
  if (fam !== 'small') col('Rate', L.active ? `${L.ratePerMin}/min` : '–');
  col('Ankunft', s.eta && s.eta.minutes <= 180 ? hhmm(s.eta.at) : '–');
  if (fam !== 'small') { col('Böen', s.gust.expectedKmh ? `${s.gust.expectedKmh}` : '–'); col('Hagel', s.hail.maxCm >= 1 ? `${s.hail.maxCm} cm` : '–'); }
  w.addSpacer();
  txt(w, `Stand ${hhmm(s.updated)} · ${s.station.tempC ?? '–'} °C`, 9, '#8b95b2');
}

if (config.runsInWidget) Script.setWidget(w); else await w.presentMedium();
Script.complete();
