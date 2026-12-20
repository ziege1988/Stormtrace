import { analyze, LEVELS } from './shared/analysis.js';
import { compassDe, buildProfiles, kinematics, windVector } from './shared/env.js';
import { analyzeRadar, decodeBrightSky, rateColor, RADAR_SCALE, RATE, findCells } from './shared/radar-core.js';
import { demoSamples, demoEnv, demoRadarGrid, demoProfiles } from './shared/demo.js';
import { updateEvent } from './shared/archive.js';

// ============================================================ Grundlagen
const $ = (id) => document.getElementById(id);
const MIN = 60000;
const cfg = {
  get base() { return (localStorage.getItem('st.base') || '').replace(/\/$/, ''); },
  get token() { return localStorage.getItem('st.token') || ''; },
  get demo() { return localStorage.getItem('st.demo') === '1'; },
};
const hm = (ms) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const dmy = (ms) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
const fx = (v, d = 1) => (v == null || Number.isNaN(v) ? '–' : (Math.round(v * 10 ** d) / 10 ** d).toFixed(d).replace('.', ','));
const fi = (v) => (v == null ? '–' : String(Math.round(v)));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LVC = LEVELS.map((l) => l.color);

async function api(path, opt = {}) {
  const res = await fetch(`${cfg.base}${path}`, { ...opt, headers: { ...(opt.headers || {}), ...(cfg.token ? { 'x-stormtrace-token': cfg.token } : {}) } });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || `${path}: HTTP ${res.status}`); }
  return res;
}

const state = { status: null, grid: null, samples: [], log: [], events: null, eventCache: new Map(), demo: false, tab: 'lage' };

// ============================================================ Daten laden
async function load(refresh = false) {
  $('error-banner').hidden = true;
  if (cfg.demo) return loadDemo();
  try {
    state.status = await (await api(`/api/status${refresh ? '?refresh=1' : ''}`)).json();
    state.demo = false; localStorage.setItem('st.everConnected', '1');
    const hist = await (await api('/api/history')).json().catch(() => ({}));
    state.samples = hist.samples || []; state.log = hist.log || [];
    render();
    if (state.tab === 'radar' || !state.grid) loadRadar().catch((e) => showError('Radar: ' + e.message));
    if (state.tab === 'archiv') loadEvents();
  } catch (e) {
    if (!cfg.base && !localStorage.getItem('st.everConnected')) return loadDemo();
    showError('Keine Verbindung zum Stormtrace-Server: ' + e.message);
  }
}

async function loadRadar() {
  const j = await (await api('/api/radar?dist=100')).json();
  state.grid = await decodeBrightSky(j, 100);
  drawRadar();
}

async function loadEvents() {
  if (state.demo) return renderArchive();
  try { state.events = (await (await api('/api/events')).json()).events; renderArchive(); }
  catch (e) { showError('Archiv: ' + e.message); }
}

function demoHome() {
  const lh = JSON.parse(localStorage.getItem('st.home') || 'null');
  return lh ? { ...lh } : { lat: 50.11, lon: 8.68, name: 'Demo' };
}

function loadDemo() {
  const now = Date.now();
  const grid = demoRadarGrid(now, 100);
  const samples = demoSamples(now);
  const env = { ...demoEnv(), ...demoProfiles(buildProfiles, kinematics, now) };
  const pre = analyze({ samples, env, now });
  const radar = analyzeRadar(grid, now, { strikeDistKm: pre.lightning.nearest10Km });
  const status = analyze({ samples, env, radar, now, alerts: [{ id: 'demo', event: 'SCHWERES GEWITTER', headline: 'Amtliche UNWETTERWARNUNG vor SCHWEREM GEWITTER (Beispiel)', severity: 'severe', description: 'Beispiel: schwere Gewitter mit Sturmböen um 85 km/h, Starkregen um 30 l/m² und Hagel um 3 cm.' }] });
  status.home = demoHome();
  status.event = { id: 'live', start: now - 52 * MIN, strikesTotal: 365, peakLevel: status.level, frames: 11 };
  Object.assign(state, { status, grid, samples, demo: true, log: [
    { t: now - 50 * MIN, title: '🟠 Gewitter in der Region: Blitze in 39 km', priority: 3 },
    { t: now - 24 * MIN, title: '🟠 Gewitter in der Nähe: Blitze in 15 km · nähert sich', priority: 4 },
    { t: now - 8 * MIN, title: '⚡ Gewitter verstärkt sich rasch', priority: 4 },
    { t: now - 4 * MIN, title: '🔴 Unwettergefahr: Blitze in 9 km · Ankunft ~20 min', priority: 5 },
    { t: now - 2 * MIN, title: '🌪 Böenfront erreicht dich', priority: 5 },
  ] });
  if (!state.events) state.events = demoArchive(now);
  render(); drawRadar();
  if (state.tab === 'archiv') renderArchive();
}

// Beispiel-Archiv: das Demo-Gewitter um einige Tage verschoben durchsimuliert
function demoArchive(now) {
  const mk = (shift, scale, extra) => {
    const t0 = now - shift, all = demoSamples(t0).map((s) => ({ ...s, gustKmh: s.gustKmh * scale }));
    const grid = demoRadarGrid(t0, 40);
    let ev = null, fin = null;
    for (let t = t0 - 60 * MIN; t <= t0; t += 2 * MIN) {
      const s = analyze({ samples: all.filter((x) => x.t <= t), env: demoEnv(), now: t });
      ev = updateEvent(ev, s, t, { radarFrame: { t, b64: null } }).ev;
    }
    const calm = [...all], last = all[all.length - 1];
    for (let t = t0 + 2 * MIN; t <= t0 + 40 * MIN && !fin; t += 2 * MIN) {
      calm.push({ ...last, t, gustKmh: 12, rainRateMmH: t < t0 + 20 * MIN ? 18 : 0, rainDailyMm: last.rainDailyMm + Math.min(20, (t - t0) / MIN) * 1.1 });
      const r = updateEvent(ev, analyze({ samples: calm, env: demoEnv(), now: t }), t);
      ev = r.ev; fin = r.finished;
    }
    if (fin) { fin.demoGrid = grid; Object.assign(fin, extra); }
    return fin;
  };
  return [
    mk(3 * 86400000, 1, { id: 'demo-1', hailMeasuredCm: 2.5, damage: 'Blätter abgeschlagen, keine Schäden am Haus', note: 'Hagel ca. 3 Minuten, Böe hat Gartenstuhl umgeworfen.' }),
    mk(11 * 86400000 + 5 * 3600000, 0.8, { id: 'demo-2', note: 'Abends, viel Wetterleuchten.', peakLevel: 3, peakScore: 48, strikesTotal: 142, maxRatePerMin: 4.1, maxStrikes10: 41, nearestKm: 12, maxGustKmh: 54, rainSumMm: 9.8, maxRainRate: 31, hailMaxCm: 1, hailLabel: 'Hagel 1–3 cm möglich', durationMin: 43, jumps: 0, outflow: false }),
  ].filter(Boolean);
}

function showError(msg) { const b = $('error-banner'); b.textContent = msg; b.hidden = false; }

// ============================================================ Tabs
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
function setTab(t) {
  state.tab = t;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('on', s.id === `tab-${t}`));
  if (t === 'radar') { if (map) setTimeout(() => map.invalidateSize(), 50); if (!state.grid && !state.demo) loadRadar().catch((e) => showError('Radar: ' + e.message)); else drawRadar(); }
  if (t === 'profil') renderProfile();
  if (t === 'archiv') { if (state.events == null || !state.demo) loadEvents(); else renderArchive(); }
  if (t === 'lage') drawMeteogram();
}

// ============================================================ LAGE
function render() {
  const s = state.status; if (!s) return;
  $('demo-banner').hidden = !state.demo;
  document.documentElement.style.setProperty('--lv', s.color);
  $('place').textContent = s.home?.name || '–';
  $('coords').textContent = s.home ? `${fx(s.home.lat, 3)}N ${fx(s.home.lon, 3)}E` : '–';
  $('updated').textContent = hm(s.updated);
  $('chip').textContent = `L${s.level}`; $('chip').style.background = s.color;
  $('st-level').textContent = `STUFE ${s.level}/5`;
  $('st-name').textContent = s.levelName;
  $('st-score').textContent = s.score;
  $('st-scale').innerHTML = LEVELS.map((l) => `<i class="${l.level <= s.level && s.level > 0 ? 'on' : ''}" style="--c:${l.color}"></i>`).join('');
  $('st-head').textContent = s.headline;
  $('st-eta').innerHTML = s.eta && s.eta.minutes <= 180
    ? `ETA ${hm(s.eta.at)} (+${s.eta.minutes} min) <small>· ${esc(s.eta.source)} · Sicherheit ${s.eta.confidence}${s.eta.all?.length > 1 ? ' · ' + s.eta.all.slice(1).map((e) => `${e.min}′ ${e.source.replace(/ \(.*\)/, '')}`).join(' · ') : ''}</small>`
    : '';
  const st = s.station;
  $('age').textContent = st.sampleAgeMin != null ? `Station vor ${st.sampleAgeMin} min · ${st.source || ''}` : '';

  const L = s.lightning, e = s.env, k = e?.kinematics, r = s.radar, g = s.gust, hl = s.hail;
  const C = (key, val, unit = '', sub = '', cls = '') => `<div class="cell ${cls}"><div class="k">${key}</div><div class="v">${val}${unit ? `<small>${unit}</small>` : ''}</div><div class="s">${sub || '&nbsp;'}</div></div>`;
  const G = (t) => `<div class="grp">${t}</div>`;
  const near = L.nearest10Km ?? L.nearestKm;
  const mv = r?.motion;
  $('grid').innerHTML = [
    G('BLITZ'),
    C('Distanz', L.active ? fi(near) : '–', 'km', L.active ? `letzter vor ${L.lastStrikeAgoMin}′` : 'keine (30′)', near != null && near <= 10 ? 'hot' : near != null && near <= 20 ? 'warm' : ''),
    C('Rate', fx(L.ratePerMin), '/min', L.jump ? 'BLITZSPRUNG' : `${L.trend} (vorher ${fx(L.strikesPrev10 / 10)})`, L.jump ? 'hot' : ''),
    C('Blitze 10′', L.strikes10, '', `30′ ${L.strikes30} · 60′ ${L.strikes60}`),
    C('Annäherung', L.approach.speedKmh != null ? (L.approach.speedKmh > 0 ? '+' : '') + L.approach.speedKmh : '–', 'km/h', `${L.approach.state} · R² ${fx(L.approach.r2, 2)}`),
    G('ZUGBAHN'),
    C('Zelle', r?.stormCell ? `${fi(r.stormCell.distKm)} ${compassDe(r.stormCell.bearing)}` : '–', r?.stormCell ? 'km' : '', r?.stormCell ? `Kern ${fi(r.stormCell.maxMmH)} mm/h${r.stormCell.matchedLightning ? ' ◆' : ''}` : 'kein Kern ≥20 mm/h'),
    C('Zug (Radar)', mv ? `${mv.speedKmh}` : '–', mv ? 'km/h' : '', mv ? `→ ${compassDe(mv.dirToDeg)} (${mv.dirToDeg}°)` : ''),
    C('Zug (Modell)', k?.bunkersRM ? `${k.bunkersRM.speedKmh}` : e?.stormMotion ? `${e.stormMotion.speedKmh}` : '–', 'km/h', k?.bunkersRM ? `→ ${k.bunkersRM.toName} Bunkers RM` : e?.stormMotion ? `aus ${e.stormMotion.fromName}` : ''),
    C('ETA', s.eta && s.eta.minutes <= 180 ? hm(s.eta.at) : '–', '', s.eta ? `+${s.eta.minutes} min · ${s.eta.confidence}` : '', s.eta && s.eta.minutes <= 20 ? 'hot' : ''),
    G('WIND'),
    C('Böe aktuell', fx(st.gustKmh), 'km/h', `Mittel ${fx(st.windKmh)} · ${st.windDirName}`, (st.gustKmh ?? 0) >= 60 ? 'hot' : ''),
    C('Böe max 10′', fx(st.gustMax10), 'km/h', g.label),
    C('Erwartet', fi(g.expectedKmh), 'km/h', g.hints[0] || (e ? `Modell ${fi(e.gustModelKmh)}` : ''), (g.expectedKmh ?? 0) >= 75 ? 'warm' : ''),
    C('Böenfront', st.outflow ? 'JA' : 'nein', '', `Δp ${fx(st.pressJump)} · ΔT −${fx(st.tempDrop)}`, st.outflow ? 'hot' : ''),
    G('NIEDERSCHLAG'),
    C('Regenrate', fx(st.rainRate), 'mm/h', `Ereignis ${fx(st.rainEvent)} mm`),
    C('Tagessumme', fx(st.rainDaily), 'mm', ''),
    C('Radar Ort', r?.available ? fx(r.nowRateAtHome) : '–', 'mm/h', r?.available ? `Spitze Prog. ${fi(r.peakForecastMmH)}` : ''),
    C('Starkregen in', r?.etaHeavyMin != null ? r.etaHeavyMin : '–', r?.etaHeavyMin != null ? 'min' : '', r?.etaRainMin != null ? `Regen in ${r.etaRainMin}′` : ''),
    G('HAGEL'),
    C('Max. (Schätz.)', hl.maxCm >= 1 ? fx(hl.maxCm) : '<1', 'cm', hl.label, hl.maxCm >= 2 ? 'hot' : hl.maxCm >= 1 ? 'warm' : ''),
    C('Wahrsch.', hl.probability, '', ''),
    C('SHIP', fx(hl.ship, 2), '', 'sig. Hagelparameter'),
    C('Live-Hinweis', hl.hints.length ? hl.hints.length : '–', '', hl.hints[0] || ''),
    G('STATION'),
    C('Temperatur', fx(st.tempC), '°C', `Taupunkt ${fx(st.dewC)} · rF ${fi(st.humidity)}%`),
    C('Luftdruck', fx(st.pressHpa), 'hPa', `3h ${st.pressTrend3h > 0 ? '+' : ''}${fx(st.pressTrend3h)}`),
    C('Δp 15′', (st.pressJump > 0 ? '+' : '') + fx(st.pressJump), 'hPa', 'Gewitternase ≥1,2', st.pressJump >= 1.2 ? 'warm' : ''),
    C('ΔT 20′', '−' + fx(st.tempDrop), 'K', 'Kaltluftausfluss ≥3', st.tempDrop >= 3 ? 'warm' : ''),
    G('UMGEBUNG'),
    C('CAPE', e ? fi(e.capeMax12) : '–', 'J/kg', e ? `jetzt ${fi(e.cape)} · LI ${fx(e.liMin12)}` : ''),
    C('Scherung 0–6', fx(k?.shear06 ?? e?.shear06), 'm/s', k ? `0–1 km ${fx(k.shear01)}` : ''),
    C('SRH 0–3', fi(k?.srh03), 'm²/s²', k ? k.rating : ''),
    C('Gewitter-W.', e ? e.probability : '–', '%', e ? e.organisation : ''),
  ].join('');

  $('reasons').innerHTML = (s.reasons.length ? s.reasons : ['Keine Auffälligkeiten']).map((x) => `<li><span class="t">›</span>${esc(x)}</li>`).join('') +
    (s.errors || []).map((x) => `<li style="color:#e8a05a"><span class="t">!</span>${esc(x)}</li>`).join('');
  const sent = [...(state.log || [])].reverse().slice(0, 8);
  $('sent').innerHTML = sent.length ? sent.map((m) => `<li><span class="t">${hm(m.t)}</span><span class="p" style="color:${['', '#7c8797', '#7c8797', '#e8b33a', '#ef6c00', '#ff5252'][m.priority] || '#7c8797'}">P${m.priority}</span><span>${esc(m.title)}</span></li>`).join('') : '<li><span class="t">–</span>keine</li>';
  $('alerts-panel').hidden = !s.alerts?.length;
  $('alerts').innerHTML = (s.alerts || []).map((a) => `<li><div><b>${esc(a.headline || a.event)}</b><div class="fn">${esc((a.description || '').slice(0, 300))}</div></div></li>`).join('');

  drawMeteogram();
  if (state.tab === 'profil') renderProfile();
  if (map) updateOverlays();
}

// ------------------------------------------------------------ Diagramme (Canvas)
function canvasCtx(c, h) {
  const dpr = window.devicePixelRatio || 1, w = c.clientWidth || 600;
  c.style.height = h + 'px'; c.width = w * dpr; c.height = h * dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
  return { g, w, h };
}
const CSS = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

// Mehrspurige Zeitreihe: rows = [{label, unit, kind:'line'|'bars'|'dots', pts:[{t,v,n?}], color, min?, max?, inv?}]
function drawStack(c, rows, t0, t1, rowH = 46) {
  const padL = 60, padR = 8, top = 4, axisH = 16;
  const { g, w } = canvasCtx(c, rows.length * rowH + top + axisH);
  const X = (t) => padL + ((t - t0) / (t1 - t0)) * (w - padL - padR);
  const mono = '10px ' + CSS('--mono');
  g.font = mono;
  rows.forEach((row, i) => {
    const y0 = top + i * rowH, y1 = y0 + rowH - 6;
    const vals = row.pts.map((p) => p.v).filter((v) => v != null);
    let lo = row.min ?? Math.min(...vals), hi = row.max ?? Math.max(...vals);
    if (!vals.length) { lo = 0; hi = 1; }
    if (hi - lo < (row.minSpan || 1)) { const m = (hi + lo) / 2; lo = m - (row.minSpan || 1) / 2; hi = m + (row.minSpan || 1) / 2; }
    const Y = (v) => (row.inv ? y0 + ((v - lo) / (hi - lo)) * (y1 - y0) : y1 - ((v - lo) / (hi - lo)) * (y1 - y0));
    g.strokeStyle = CSS('--line'); g.lineWidth = 1;
    g.strokeRect(padL + 0.5, y0 + 0.5, w - padL - padR - 1, y1 - y0);
    g.fillStyle = CSS('--muted'); g.textAlign = 'right';
    g.fillText(row.label, padL - 4, y0 + 10);
    g.fillStyle = CSS('--dim');
    g.fillText(`${fx(row.inv ? lo : hi, row.dec ?? 0)}`, padL - 4, y0 + 21);
    g.fillText(`${fx(row.inv ? hi : lo, row.dec ?? 0)}${row.unit}`, padL - 4, y1);
    g.save(); g.beginPath(); g.rect(padL, y0, w - padL - padR, y1 - y0); g.clip();
    if (row.kind === 'bars') {
      const bw = Math.max(2, ((w - padL - padR) * (row.binMs || 2 * MIN)) / (t1 - t0) - 1);
      g.fillStyle = row.color;
      for (const p of row.pts) if (p.v) g.fillRect(X(p.t) - bw / 2, Y(p.v), bw, y1 - Y(p.v));
    } else if (row.kind === 'dots') {
      for (const p of row.pts) { if (p.v == null) continue; g.beginPath(); g.fillStyle = typeof row.color === 'function' ? row.color(p) : row.color; g.arc(X(p.t), Y(p.v), Math.min(6, 1.8 + Math.sqrt(p.n || 1) * 0.7), 0, 7); g.fill(); }
    } else {
      g.strokeStyle = row.color; g.lineWidth = 1.5; g.beginPath(); let on = false;
      for (const p of row.pts) { if (p.v == null) { on = false; continue; } if (on) g.lineTo(X(p.t), Y(p.v)); else { g.moveTo(X(p.t), Y(p.v)); on = true; } }
      g.stroke();
      if (row.thresh != null) { g.setLineDash([3, 3]); g.strokeStyle = '#ff6b6b80'; g.beginPath(); g.moveTo(padL, Y(row.thresh)); g.lineTo(w - padR, Y(row.thresh)); g.stroke(); g.setLineDash([]); }
    }
    g.restore();
  });
  // Zeitachse
  const yA = top + rows.length * rowH + 10; g.fillStyle = CSS('--dim'); g.textAlign = 'center';
  const span = t1 - t0, step = span > 4 * 3600000 ? 60 * MIN : span > 100 * MIN ? 30 * MIN : 15 * MIN;
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
    g.fillText(hm(t), X(t), yA);
    g.strokeStyle = CSS('--line'); g.beginPath(); g.moveTo(X(t) + 0.5, top); g.lineTo(X(t) + 0.5, yA - 9); g.stroke();
  }
}

const distColor = (p) => (p.v <= 10 ? '#ff5252' : p.v <= 20 ? '#ffa726' : '#e8d33a');

function drawMeteogram() {
  const s = state.status; if (!s || state.tab !== 'lage') return;
  const t1 = s.updated, t0 = t1 - 90 * MIN;
  const sm = state.samples.filter((x) => x.t >= t0);
  const ev = s.lightning.events || [];
  // Blitzrate in 5-min-Klassen
  const bins = []; for (let t = t0; t < t1; t += 5 * MIN) bins.push({ t: t + 2.5 * MIN, v: ev.filter((e) => e.t > t && e.t <= t + 5 * MIN).reduce((a, e) => a + e.n, 0) });
  drawStack($('meteo'), [
    { label: 'Blitz km', unit: '', kind: 'dots', pts: ev.filter((e) => e.t >= t0).map((e) => ({ t: e.t, v: e.distKm, n: e.n })), color: distColor, min: 0, max: 40, inv: true },
    { label: 'Blitze/5′', unit: '', kind: 'bars', pts: bins, color: '#e8b33a99', min: 0, binMs: 5 * MIN },
    { label: 'Böe km/h', unit: '', kind: 'line', pts: sm.map((x) => ({ t: x.t, v: x.gustKmh })), color: '#56c2e6', min: 0, thresh: 60 },
    { label: 'p hPa', unit: '', kind: 'line', pts: sm.map((x) => ({ t: x.t, v: x.pressHpa })), color: '#b39ddb', dec: 1, minSpan: 2 },
    { label: 'T °C', unit: '', kind: 'line', pts: sm.map((x) => ({ t: x.t, v: x.tempC })), color: '#ef9a6a', dec: 1, minSpan: 2 },
    { label: 'R mm/h', unit: '', kind: 'bars', pts: sm.map((x) => ({ t: x.t, v: x.rainRateMmH })), color: '#4f8fe0', min: 0 },
  ], t0, t1, 40);
}

// ============================================================ RADAR
let map, overlay, ringLayer, cellLayer, stationLayer, stationCtl, frameIdx = 0, playing = null;
const frameCache = new Map();

function kmToLatLng(h, dx, dy) { return [h.lat + dy / 111.32, h.lon + dx / (111.32 * Math.cos((h.lat * Math.PI) / 180))]; }

function initMap(h) {
  map = L.map('map', { zoomControl: true, attributionControl: true }).setView([h.lat, h.lon], 8);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 12, className: 'basemap-dark', attribution: '© OpenStreetMap · DWD' }).addTo(map);
  ringLayer = L.layerGroup().addTo(map); cellLayer = L.layerGroup().addTo(map); stationLayer = L.layerGroup().addTo(map);
  stationCtl = L.control({ position: 'topright' });
  stationCtl.onAdd = () => { const d = L.DomUtil.create('div', 'stbox'); d.id = 'stbox'; return d; };
  stationCtl.addTo(map);
  for (const [id, lyr] of [['lyr-rings', ringLayer], ['lyr-cells', cellLayer], ['lyr-station', stationLayer]])
    $(id).addEventListener('change', (e) => (e.target.checked ? lyr.addTo(map) : map.removeLayer(lyr)));
  $('lyr-light').addEventListener('change', updateOverlays);
  $('lyr-station').addEventListener('change', (e) => { $('stbox').style.display = e.target.checked ? '' : 'none'; });
}

function arrowIcon(deg, color, len = 34) {
  // Pfeil zeigt, wohin der Wind weht
  return L.divIcon({ className: '', iconSize: [len * 2, len * 2], iconAnchor: [len, len],
    html: `<svg width="${len * 2}" height="${len * 2}" viewBox="-${len} -${len} ${len * 2} ${len * 2}"><g transform="rotate(${deg})"><line x1="0" y1="${len * 0.15}" x2="0" y2="-${len * 0.85}" stroke="${color}" stroke-width="2.5"/><path d="M0 -${len} L-5 -${len * 0.7} L5 -${len * 0.7} Z" fill="${color}"/></g></svg>` });
}

function updateOverlays() {
  const s = state.status; if (!s?.home || !map) return;
  const h = s.home; ringLayer.clearLayers(); cellLayer.clearLayers(); stationLayer.clearLayers();
  for (const km of [10, 20, 40, 80]) {
    L.circle([h.lat, h.lon], { radius: km * 1000, color: '#5d6e90', weight: 1, opacity: 0.7, fill: false, dashArray: '2 5' }).addTo(ringLayer);
    L.marker(kmToLatLng(h, 0, km), { icon: L.divIcon({ className: 'ring-lbl', html: `${km}`, iconSize: [20, 10], iconAnchor: [-2, 10] }) }).addTo(ringLayer);
  }
  // Stationsdaten: Zuhause, Wind, Blitzring
  const L0 = s.lightning, st = s.station, d = L0.nearest10Km ?? L0.nearestKm;
  L.marker([h.lat, h.lon], { icon: L.divIcon({ className: '', html: '<div class="home-dot"></div>', iconSize: [10, 10] }) }).addTo(stationLayer);
  if (st.windDir != null && (st.gustKmh ?? 0) > 0) L.marker([h.lat, h.lon], { icon: arrowIcon((st.windDir + 180) % 360, '#56c2e6'), interactive: false }).addTo(stationLayer);
  if (L0.active && d != null && $('lyr-light').checked) {
    L.circle([h.lat, h.lon], { radius: d * 1000, color: '#e8d33a', weight: 2.5, fill: false, className: 'pulse' }).bindTooltip(`Blitzentfernung ${d} km (Station)`).addTo(stationLayer);
  }
  $('stbox') && ($('stbox').innerHTML = `<b>STATION ${hm(s.updated)}</b><br>T ${fx(st.tempC)} °C · p ${fx(st.pressHpa)}<br>Böe ${fx(st.gustKmh)} km/h ${st.windDirName}<br>Regen ${fx(st.rainRate)} mm/h<br>⚡ ${L0.active ? `${d} km · ${fx(L0.ratePerMin)}/min` : 'keine'}`);
  // Zellen und Zugbahn
  const r = s.radar; const cells = r?.cells || [];
  for (const c of cells) {
    const rad = (c.bearing * Math.PI) / 180, pos = kmToLatLng(h, c.distKm * Math.sin(rad), c.distKm * Math.cos(rad));
    const isStorm = r.stormCell && c.distKm === r.stormCell.distKm && c.bearing === r.stormCell.bearing;
    L.circleMarker(pos, { radius: 3, color: isStorm ? '#e8b33a' : '#ccc', weight: 1, fillOpacity: 1 }).addTo(cellLayer);
    if (isStorm) L.marker(pos, { icon: L.divIcon({ className: '', html: `<div class="cell-tag">◆ ${c.maxMmH} mm/h</div>`, iconSize: [80, 16], iconAnchor: [-6, 8] }) }).addTo(cellLayer);
  }
  const m = r?.motion || (s.env?.kinematics?.bunkersRM) || (s.env?.stormMotion);
  if (r?.stormCell && m) {
    const c = r.stormCell, rad = (c.bearing * Math.PI) / 180, p0 = [c.distKm * Math.sin(rad), c.distKm * Math.cos(rad)];
    const r2 = (m.dirToDeg * Math.PI) / 180, pts = [];
    for (const min of [0, 15, 30, 45, 60]) pts.push(kmToLatLng(h, p0[0] + (m.speedKmh * min / 60) * Math.sin(r2), p0[1] + (m.speedKmh * min / 60) * Math.cos(r2)));
    L.polyline(pts, { color: '#e8b33a', weight: 2, dashArray: '6 4' }).addTo(cellLayer);
    pts.slice(1).forEach((p, i) => L.circleMarker(p, { radius: 2.5, color: '#e8b33a', fillOpacity: 1 }).bindTooltip(`+${(i + 1) * 15} min`).addTo(cellLayer));
  }
  // Tabelle
  $('cells').innerHTML = `<thead><tr><th>#</th><th>Dist km</th><th>Rand km</th><th>Peilung</th><th>Kern mm/h</th><th>Fläche km²</th></tr></thead><tbody>` +
    (cells.length ? cells.map((c, i) => { const st2 = r.stormCell && c.distKm === r.stormCell.distKm && c.bearing === r.stormCell.bearing; return `<tr class="${st2 ? 'hl' : ''}"><td>${st2 ? '◆' : i + 1}</td><td>${c.distKm}</td><td>${c.edgeKm}</td><td>${c.bearing}° ${compassDe(c.bearing)}</td><td>${c.maxMmH}</td><td>${c.areaKm2}</td></tr>`; }).join('') : '<tr><td colspan="6">keine Kerne im Umkreis</td></tr>') + '</tbody>' +
    (r?.motion ? `<tfoot><tr><td colspan="6" style="text-align:left;color:var(--muted)">Zug ${r.motion.speedKmh} km/h → ${compassDe(r.motion.dirToDeg)} · Annäherung ${r.motion.closingKmh} km/h${r.motion.etaMin != null ? ` · Ankunft ~${r.motion.etaMin} min` : ''}</td></tr></tfoot>` : '');
}

// Raster in ein Lat/Lon-Bild umprojizieren (berücksichtigt Drehung des RADOLAN-Gitters)
function frameImage(grid, frame, box) {
  const cv = document.createElement('canvas'); const g = cv.getContext('2d');
  if (!box) {
    cv.width = grid.w; cv.height = grid.h; const img = g.createImageData(grid.w, grid.h);
    for (let i = 0; i < frame.data.length; i++) { const col = frame.data[i] ? rateColor(RATE(frame.data[i])) : null; if (col) img.data.set(col, i * 4); }
    g.putImageData(img, 0, 0); return cv.toDataURL();
  }
  const W = Math.round(grid.w * 1.15), H = Math.round(grid.h * 1.15); cv.width = W; cv.height = H;
  const img = g.createImageData(W, H); const { tl, tr, bl, br } = grid.corners;
  for (let y = 0; y < grid.h; y++) {
    const v = y / (grid.h - 1);
    for (let x = 0; x < grid.w; x++) {
      const val = frame.data[y * grid.w + x]; if (!val) continue;
      const col = rateColor(RATE(val)); if (!col) continue;
      const u = x / (grid.w - 1);
      const lon = (1 - v) * ((1 - u) * tl[0] + u * tr[0]) + v * ((1 - u) * bl[0] + u * br[0]);
      const lat = (1 - v) * ((1 - u) * tl[1] + u * tr[1]) + v * ((1 - u) * bl[1] + u * br[1]);
      const px = Math.round(((lon - box.w) / (box.e - box.w)) * (W - 1)), py = Math.round(((box.n - lat) / (box.n - box.s)) * (H - 1));
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (px + ox < W && py + oy < H) img.data.set(col, ((py + oy) * W + px + ox) * 4);
    }
  }
  g.putImageData(img, 0, 0); return cv.toDataURL();
}

function showFrame(i) {
  const grid = state.grid, s = state.status; if (!grid?.frames[i] || !map) return;
  frameIdx = i; $('slider').value = String(i);
  const f = grid.frames[i], h = s.home; let sw, ne, box = null;
  if (grid.corners) {
    const c = Object.values(grid.corners);
    box = { w: Math.min(...c.map((p) => p[0])), e: Math.max(...c.map((p) => p[0])), s: Math.min(...c.map((p) => p[1])), n: Math.max(...c.map((p) => p[1])) };
    sw = [box.s, box.w]; ne = [box.n, box.e];
  } else {
    const k = grid.kmPerPx || 1;
    sw = kmToLatLng(h, (-grid.home.x - 0.5) * k, (-(grid.h - 1 - grid.home.y) - 0.5) * k);
    ne = kmToLatLng(h, (grid.w - 1 - grid.home.x + 0.5) * k, (grid.home.y + 0.5) * k);
  }
  let url = frameCache.get(f); if (!url) { url = frameImage(grid, f, box); frameCache.set(f, url); }
  if (!overlay) overlay = L.imageOverlay(url, [sw, ne], { opacity: 0.88 }).addTo(map);
  else { overlay.setUrl(url); overlay.setBounds(L.latLngBounds(sw, ne)); }
  const fc = f.t > s.updated + 2.5 * MIN, lbl = $('frame-label');
  lbl.textContent = `${hm(f.t)} ${fc ? `PROGNOSE +${Math.round((f.t - s.updated) / MIN)}′` : 'MESSUNG'}`;
  lbl.classList.toggle('fc', fc);
}

function drawRadar() {
  const s = state.status, grid = state.grid; if (!s?.home || !grid || state.tab !== 'radar') return;
  if (!map) initMap(s.home);
  setTimeout(() => map.invalidateSize(), 30);
  frameCache.clear(); updateOverlays();
  $('slider').max = String(grid.frames.length - 1);
  let last = 0; grid.frames.forEach((f, i) => { if (f.t <= s.updated + 2.5 * MIN) last = i; });
  showFrame(last);
  $('legend').innerHTML = RADAR_SCALE.map(([t, c]) => `<span><i style="background:rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})"></i>${String(t).replace('.', ',')}</span>`).join('') + '<span style="width:auto;margin-left:4px">mm/h</span>';
}
$('slider').addEventListener('input', (e) => { stopPlay(); showFrame(+e.target.value); });
function stopPlay() { if (playing) { clearInterval(playing); playing = null; $('btn-play').textContent = '▶'; } }
$('btn-play').addEventListener('click', () => {
  if (playing) return stopPlay();
  $('btn-play').textContent = '❚❚';
  playing = setInterval(() => showFrame((frameIdx + 1) % (state.grid?.frames.length || 1)), 400);
});

// ============================================================ PROFIL
function uvAt(levels, z) {
  const P = levels.map((l) => ({ z: l.z, ...windVector(l.spd, l.dir) }));
  if (z <= P[0].z) return P[0];
  for (let i = 1; i < P.length; i++) if (z <= P[i].z) { const f = (z - P[i - 1].z) / (P[i].z - P[i - 1].z); return { u: P[i - 1].u + f * (P[i].u - P[i - 1].u), v: P[i - 1].v + f * (P[i].v - P[i - 1].v) }; }
  return null;
}

function renderProfile() {
  const e = state.status?.env, pr = e?.profiles?.[0], k = e?.kinematics;
  if (!pr) { $('hodo').innerHTML = '<p class="fn">Keine Profildaten (Open-Meteo nicht erreichbar).</p>'; $('kin').innerHTML = ''; $('levels').innerHTML = ''; return; }
  $('hodo-time').textContent = `${pr.time.replace('T', ' ')} · Ortszeit`;
  // ---- Hodograph (SVG)
  const S = 160, R = 140, maxV = 40, sc = R / maxV;
  const P = (u, v) => [S + u * sc, S - v * sc];
  let svg = `<svg viewBox="0 0 ${2 * S} ${2 * S}">`;
  for (const r of [10, 20, 30, 40]) svg += `<circle cx="${S}" cy="${S}" r="${r * sc}" fill="none" stroke="#1e2734"/><text x="${S + r * sc * 0.71 + 2}" y="${S - r * sc * 0.71 - 2}" fill="#4b5565" font-size="9">${r}</text>`;
  svg += `<line x1="${S - R}" y1="${S}" x2="${S + R}" y2="${S}" stroke="#2a3544"/><line x1="${S}" y1="${S - R}" x2="${S}" y2="${S + R}" stroke="#2a3544"/>`;
  svg += `<text x="${2 * S - 4}" y="${S - 4}" fill="#4b5565" font-size="9" text-anchor="end">u m/s</text><text x="${S + 4}" y="12" fill="#4b5565" font-size="9">v</text>`;
  const bands = [[0, 1, '#ff5252'], [1, 3, '#ffb300'], [3, 6, '#66bb6a'], [6, 9, '#42a5f5'], [9, 12, '#ab47bc']];
  const top = pr.levels[pr.levels.length - 1].z;
  for (const [a, b, col] of bands) {
    let d = ''; for (let z = a * 1000; z <= Math.min(b * 1000, top); z += 100) { const w = uvAt(pr.levels, Math.max(10, z)); if (!w) break; const [x, y] = P(w.u, w.v); d += `${d ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; }
    if (d) svg += `<path d="${d}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linecap="round"/>`;
  }
  for (const km of [1, 3, 6, 9]) { const w = uvAt(pr.levels, km * 1000); if (w) { const [x, y] = P(w.u, w.v); svg += `<circle cx="${x}" cy="${y}" r="2.5" fill="#d3dae4"/><text x="${x + 4}" y="${y - 3}" fill="#d3dae4" font-size="9">${km}</text>`; } }
  const mark = (m, lbl, col) => { if (!m) return; const [x, y] = P(m.u, m.v); svg += `<rect x="${x - 3}" y="${y - 3}" width="6" height="6" fill="none" stroke="${col}" stroke-width="1.5"/><text x="${x + 5}" y="${y + 3}" fill="${col}" font-size="9">${lbl}</text>`; };
  mark(k?.bunkersRM, 'RM', '#e8b33a'); mark(k?.bunkersLM, 'LM', '#7c8797'); mark(k?.meanWind, 'MW', '#56c2e6');
  if (k?.bunkersRM) { const [x, y] = P(k.bunkersRM.u, k.bunkersRM.v); const w0 = uvAt(pr.levels, 10); const [x0, y0] = P(w0.u, w0.v); svg += `<line x1="${x}" y1="${y}" x2="${x0}" y2="${y0}" stroke="#e8b33a" stroke-dasharray="2 3" stroke-width="1"/>`; }
  svg += `<g font-size="9">${bands.map(([a, b, c], i) => `<rect x="6" y="${2 * S - 14 - i * 11}" width="8" height="3" fill="${c}"/><text x="18" y="${2 * S - 11 - i * 11}" fill="#7c8797">${a}–${b} km</text>`).join('')}</g>`;
  $('hodo').innerHTML = svg + '</svg>';

  // ---- Kennwerte
  const C = (key, val, unit, sub = '') => `<div class="cell"><div class="k">${key}</div><div class="v">${val}<small>${unit}</small></div><div class="s">${sub || '&nbsp;'}</div></div>`;
  $('kin').innerHTML = [
    C('Scherung 0–1 km', fx(k?.shear01), 'm/s', 'bodennah'), C('Scherung 0–3 km', fx(k?.shear03), 'm/s', ''),
    C('Scherung 0–6 km', fx(k?.shear06), 'm/s', '≥ 20: Superzellen'), C('SRH 0–1 km', fi(k?.srh01), 'm²/s²', '≥ 100: bodennahe Rotation'),
    C('SRH 0–3 km', fi(k?.srh03), 'm²/s²', '≥ 150: rotierende Zellen'), C('Bunkers RM', k?.bunkersRM ? `${k.bunkersRM.speedKmh}` : '–', 'km/h', k?.bunkersRM ? `→ ${k.bunkersRM.toName} ${k.bunkersRM.dirToDeg}°` : ''),
    C('Mittelwind 0–6', k?.meanWind ? `${k.meanWind.speedKmh}` : '–', 'km/h', k?.meanWind ? `→ ${k.meanWind.toName}` : ''), C('CAPE max 12h', fi(e.capeMax12), 'J/kg', `LI ${fx(e.liMin12)} · CIN ${fi(e.cin)}`),
    C('Gradient 700–500', fx(e.lapseRate), 'K/km', '≥ 7: steil'), C('Nullgradgrenze', fi(e.freezingLevel), 'm', 'über NN'),
    C('Einordnung', esc(k?.rating || '–'), '', e.organisation), C('Gewitter-W.', fi(e.probability), '%', e.potentialLabel),
  ].join('');

  // ---- Profiltabelle
  $('levels').innerHTML = `<thead><tr><th>Niveau</th><th>Höhe ü. G.</th><th>Richtung</th><th>km/h</th><th>kn</th><th>T °C</th></tr></thead><tbody>` +
    [...pr.levels].reverse().map((l) => `<tr><td>${l.label}</td><td>${l.z >= 1000 ? fx(l.z / 1000) + ' km' : fi(l.z) + ' m'}</td><td>${fi(l.dir)}° ${compassDe(l.dir)}</td><td>${fi(l.spd * 3.6)}</td><td>${fi(l.spd * 1.944)}</td><td>${fx(l.t)}</td></tr>`).join('') + '</tbody>';
  drawXsec(e.profiles);
}

// Windfahne (meteorologisch): Schaft zeigt in die Herkunftsrichtung, 10 kn = langer, 5 kn = kurzer Strich, 50 kn = Wimpel
function barb(g, x, y, kn, dirFrom, col, len = 20) {
  const a = (dirFrom * Math.PI) / 180, ux = Math.sin(a), uy = -Math.cos(a);
  const ex = x + ux * len, ey = y + uy * len;
  g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1.3;
  g.beginPath(); g.arc(x, y, 1.6, 0, 7); g.fill();
  if (kn < 2.5) return;
  g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke();
  let rest = Math.round(kn / 5) * 5, pos = 0;
  const px = -uy, py = ux; // senkrecht (Nordhalbkugel: Fahnen rechts vom Schaft)
  while (rest >= 50) { const bx = ex - ux * pos, by = ey - uy * pos; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + px * 8 - ux * 2.5, by + py * 8 - uy * 2.5); g.lineTo(bx - ux * 5, by - uy * 5); g.fill(); pos += 6; rest -= 50; }
  while (rest >= 10) { const bx = ex - ux * pos, by = ey - uy * pos; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + px * 8 + ux * 2.5, by + py * 8 + uy * 2.5); g.stroke(); pos += 3.5; rest -= 10; }
  if (rest >= 5) { if (pos === 0) pos = 3.5; const bx = ex - ux * pos, by = ey - uy * pos; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + px * 4.5 + ux * 1.3, by + py * 4.5 + uy * 1.3); g.stroke(); }
}
const speedColor = (kmh) => (kmh >= 150 ? '#ab47bc' : kmh >= 110 ? '#ef5350' : kmh >= 80 ? '#ffa726' : kmh >= 50 ? '#e8d33a' : kmh >= 25 ? '#66bb6a' : '#78909c');

function drawXsec(profiles) {
  const labels = ['10 m', '925 hPa', '850 hPa', '700 hPa', '600 hPa', '500 hPa', '400 hPa', '300 hPa', '250 hPa'];
  const rows = labels.filter((lb) => profiles.some((p) => p.levels.some((l) => l.label === lb)));
  const padL = 54, padB = 18, rowH = 30;
  const { g, w } = canvasCtx($('xsec'), rows.length * rowH + padB + 8);
  const colW = (w - padL - 10) / profiles.length;
  g.font = '10px ' + CSS('--mono');
  rows.forEach((lb, i) => {
    const y = 8 + (rows.length - 1 - i) * rowH + rowH / 2;
    g.fillStyle = CSS('--muted'); g.textAlign = 'right'; g.fillText(lb.replace(' hPa', ''), padL - 8, y + 3);
    g.strokeStyle = CSS('--line'); g.beginPath(); g.moveTo(padL, y + 0.5); g.lineTo(w - 10, y + 0.5); g.stroke();
    profiles.forEach((p, j) => {
      const l = p.levels.find((q) => q.label === lb); if (!l) return;
      barb(g, padL + colW * (j + 0.5), y, l.spd * 1.944, l.dir, speedColor(l.spd * 3.6), Math.min(20, rowH * 0.7));
    });
  });
  g.fillStyle = CSS('--dim'); g.textAlign = 'center';
  profiles.forEach((p, j) => { if (j % (colW < 40 ? 2 : 1) === 0) g.fillText(p.time.slice(11, 16), padL + colW * (j + 0.5), 8 + rows.length * rowH + 10); });
  g.textAlign = 'left'; g.fillText('hPa', 4, 8 + rows.length * rowH + 10);
}

// ============================================================ ARCHIV
function renderArchive() {
  const ev = state.events || [], s = state.status;
  $('ev-count').textContent = `${ev.length} Ereignisse`;
  if (s?.event) {
    $('ev-live').hidden = false;
    $('ev-live').innerHTML = `<div class="ph">● Aufzeichnung läuft <span class="ph-r mono">seit ${hm(s.event.start)}</span></div><div class="mono" style="font-size:11.5px">${s.event.strikesTotal} Blitze · Spitzenstufe ${s.event.peakLevel} · ${s.event.frames} Radarbilder gesichert</div>`;
  } else $('ev-live').hidden = true;
  $('events').innerHTML = `<thead><tr><th>Datum</th><th>Start</th><th>Dauer</th><th>St.</th><th>Blitze</th><th>max/min</th><th>nächst. km</th><th>Böe km/h</th><th>Regen mm</th><th>Hagel cm</th></tr></thead><tbody>` +
    (ev.length ? ev.map((e) => `<tr data-id="${esc(e.id)}"><td>${dmy(e.start)}</td><td>${hm(e.start)}</td><td>${e.durationMin}′</td><td><span class="lv" style="background:${LVC[e.peakLevel]}">${e.peakLevel}</span></td><td>${e.strikesTotal}</td><td>${fx(e.maxRatePerMin)}</td><td>${e.nearestKm ?? '–'}</td><td>${fi(e.maxGustKmh)}</td><td>${fx(e.rainSumMm)}</td><td>${e.hailMeasuredCm != null ? `<b>${fx(e.hailMeasuredCm)}</b> gem.` : e.hailMaxCm >= 1 ? `≤${fx(e.hailMaxCm)}` : '–'}</td></tr>`).join('') : '<tr><td colspan="10">Noch keine Gewitter aufgezeichnet.</td></tr>') + '</tbody>';
  $('events').querySelectorAll('tbody tr[data-id]').forEach((tr) => tr.addEventListener('click', () => openEvent(tr.dataset.id)));
}

let clipTimer = null;
async function openEvent(id) {
  let e = state.events.find((x) => x.id === id);
  if (!state.demo) {
    if (!state.eventCache.has(id)) { try { state.eventCache.set(id, await (await api(`/api/events/${id}`)).json()); } catch (err) { return showError(err.message); } }
    e = state.eventCache.get(id);
  }
  document.querySelectorAll('#events tr').forEach((tr) => tr.classList.toggle('sel', tr.dataset.id === id));
  // Radarbilder dekodieren
  let grid = null;
  if (e.demoGrid) grid = { ...e.demoGrid, frames: e.demoGrid.frames.filter((f) => f.t >= e.start - 5 * MIN && f.t <= e.end + 10 * MIN) };
  else if (e.frames?.length && e.radarMeta) {
    grid = await decodeBrightSky({ ...e.radarMeta, radar: e.frames.map((f) => ({ timestamp: new Date(f.t).toISOString(), precipitation_5: f.b64 })) }, e.radarMeta.distanceKm || 40).catch(() => null);
  }
  const D = $('ev-detail'); D.hidden = false;
  const C = (key, val, unit = '', sub = '') => `<div class="cell"><div class="k">${key}</div><div class="v">${val}<small>${unit}</small></div><div class="s">${sub || '&nbsp;'}</div></div>`;
  D.innerHTML = `
    <div class="evhead"><span class="lv" style="background:${LVC[e.peakLevel]}">${e.peakLevel}</span><h3>${new Date(e.start).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</h3><span class="ph-r mono">${hm(e.start)}–${hm(e.end)} · ${e.durationMin} min</span></div>
    <div class="grid">
      ${C('Blitze gesamt', e.strikesTotal)}${C('Rate max', fx(e.maxRatePerMin), '/min', `max ${e.maxStrikes10} in 10′`)}${C('Nächster Blitz', e.nearestKm ?? '–', 'km')}${C('Blitzsprünge', e.jumps)}
      ${C('Böe max', fi(e.maxGustKmh), 'km/h')}${C('Regen max', fx(e.maxRainRate), 'mm/h')}${C('Regensumme', fx(e.rainSumMm), 'mm')}${C('Index max', e.peakScore)}
      ${C('Δp max', '+' + fx(e.maxPressJump), 'hPa', e.outflow ? 'Böenfront erkannt' : '')}${C('ΔT max', '−' + fx(e.maxTempDrop), 'K', `${fx(e.tempStart)} → ${fx(e.tempMin)} °C`)}${C('Hagel geschätzt', e.hailMaxCm >= 1 ? '≤' + fx(e.hailMaxCm) : '–', 'cm', e.hailLabel || '')}${C('Hagel gemessen', e.hailMeasuredCm != null ? fx(e.hailMeasuredCm) : '–', 'cm', 'eigene Beobachtung')}
      ${C('Zelle', e.cell ? `${e.cell.distKm} ${compassDe(e.cell.bearing)}` : '–', e.cell ? 'km' : '', e.cell ? `Kern ${e.cell.maxMmH} mm/h` : '')}${C('Zug', e.motion ? e.motion.speedKmh : '–', e.motion ? 'km/h' : '', e.motion ? `→ ${compassDe(e.motion.dirToDeg)}` : '')}${C('DWD', e.alerts?.length || 0, '', e.alerts?.[0]?.event || '')}${C('Radarbilder', grid?.frames.length ?? e.frameCount ?? 0)}
    </div>
    <div class="two" style="margin-top:8px">
      <div class="clip"><div class="ph">Radar-Clip <span class="ph-r mono" id="clip-lbl"></span></div><canvas id="clip"></canvas>
        <div class="tl" style="border:0;padding:0"><button class="ibtn sm" id="clip-play">▶</button><input type="range" id="clip-slider" min="0" max="${Math.max(0, (grid?.frames.length || 1) - 1)}" value="0"></div></div>
      <div><div class="ph">Verlauf</div><canvas id="ev-chart" class="chart"></canvas></div>
    </div>
    <div class="form">
      <label>Hagel gemessen (cm)<input id="ev-hail" inputmode="decimal" value="${e.hailMeasuredCm ?? ''}"></label>
      <label>Schäden<input id="ev-damage" value="${esc(e.damage || '')}"></label>
      <label style="grid-column:1/-1">Notiz<textarea id="ev-note" rows="2">${esc(e.note || '')}</textarea></label>
    </div>
    <div class="btnrow"><button class="btn primary" id="ev-save">Speichern</button><button class="btn" id="ev-export">Export JSON</button><button class="btn" id="ev-png">Radarbild speichern</button><span class="fn" id="ev-msg"></span></div>`;
  // Verlauf
  const tl = e.timeline || [];
  drawStack($('ev-chart'), [
    { label: 'Blitz km', unit: '', kind: 'dots', pts: tl.map((p) => ({ t: p.t, v: p.n10 ? p.d : null, n: p.n10 })), color: distColor, min: 0, max: 40, inv: true },
    { label: 'Blitze/10′', unit: '', kind: 'line', pts: tl.map((p) => ({ t: p.t, v: p.n10 })), color: '#e8b33a', min: 0 },
    { label: 'Böe km/h', unit: '', kind: 'line', pts: tl.map((p) => ({ t: p.t, v: p.g })), color: '#56c2e6', min: 0, thresh: 60 },
    { label: 'p hPa', unit: '', kind: 'line', pts: tl.map((p) => ({ t: p.t, v: p.p })), color: '#b39ddb', dec: 1, minSpan: 2 },
    { label: 'T °C', unit: '', kind: 'line', pts: tl.map((p) => ({ t: p.t, v: p.T })), color: '#ef9a6a', dec: 1, minSpan: 2 },
    { label: 'Stufe', unit: '', kind: 'line', pts: tl.map((p) => ({ t: p.t, v: p.lv })), color: '#ff6b6b', min: 0, max: 5 },
  ], tl[0]?.t ?? e.start, tl[tl.length - 1]?.t ?? e.end, 36);
  // Clip
  const showClip = (i) => {
    if (!grid?.frames.length) { $('clip-lbl').textContent = 'keine Radarbilder'; return; }
    const f = grid.frames[i]; drawClip($('clip'), grid, f, e); $('clip-slider').value = String(i);
    $('clip-lbl').textContent = `${hm(f.t)} · Bild ${i + 1}/${grid.frames.length}`;
  };
  let ci = 0; showClip(0);
  if (clipTimer) clearInterval(clipTimer);
  $('clip-slider').addEventListener('input', (ev) => { ci = +ev.target.value; showClip(ci); });
  $('clip-play').addEventListener('click', () => {
    if (clipTimer) { clearInterval(clipTimer); clipTimer = null; $('clip-play').textContent = '▶'; return; }
    $('clip-play').textContent = '❚❚'; clipTimer = setInterval(() => { ci = (ci + 1) % (grid?.frames.length || 1); showClip(ci); }, 450);
  });
  $('ev-save').addEventListener('click', async () => {
    const body = { hailMeasuredCm: $('ev-hail').value.replace(',', '.'), damage: $('ev-damage').value, note: $('ev-note').value };
    if (state.demo) { Object.assign(e, { hailMeasuredCm: body.hailMeasuredCm === '' ? null : +body.hailMeasuredCm, damage: body.damage, note: body.note }); renderArchive(); $('ev-msg').textContent = 'Gespeichert (Demo)'; return; }
    try { await api(`/api/events/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); state.eventCache.delete(id); await loadEvents(); $('ev-msg').textContent = 'Gespeichert'; }
    catch (err) { $('ev-msg').textContent = err.message; }
  });
  $('ev-export').addEventListener('click', () => {
    const { demoGrid, ...plain } = e;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(plain, null, 1)], { type: 'application/json' }));
    a.download = `stormtrace-${e.id}.json`; a.click();
  });
  $('ev-png').addEventListener('click', () => { const a = document.createElement('a'); a.href = $('clip').toDataURL('image/png'); a.download = `stormtrace-${e.id}-radar.png`; a.click(); });
  D.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Radar-Clip: Raster um das Zuhause mit Entfernungsringen, Zellen und Stationswerten zum Zeitpunkt
function drawClip(c, grid, f, e) {
  const W = 480, px = W / grid.w, dpr = window.devicePixelRatio || 1;
  c.width = W * dpr; c.height = W * dpr; const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#0c1118'; g.fillRect(0, 0, W, W);
  for (let i = 0; i < f.data.length; i++) { if (!f.data[i]) continue; const col = rateColor(RATE(f.data[i])); if (!col) continue; g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${col[3] / 255})`; g.fillRect((i % grid.w) * px, Math.floor(i / grid.w) * px, px + 0.5, px + 0.5); }
  const hx = grid.home.x * px, hy = grid.home.y * px, k = grid.kmPerPx || 1;
  g.strokeStyle = '#5d6e90'; g.setLineDash([2, 4]); g.lineWidth = 1; g.font = '10px ' + CSS('--mono'); g.fillStyle = '#8ea0c0';
  for (const km of [10, 20, 40]) { g.beginPath(); g.arc(hx, hy, (km / k) * px, 0, 7); g.stroke(); g.fillText(`${km}`, hx + 2, hy - (km / k) * px - 2); }
  g.setLineDash([]);
  const tp = (e.timeline || []).reduce((b, p) => (Math.abs(p.t - f.t) < Math.abs((b?.t ?? 1e15) - f.t) ? p : b), null);
  if (tp?.d != null && tp.n10) { g.strokeStyle = '#e8d33a'; g.lineWidth = 2; g.beginPath(); g.arc(hx, hy, (tp.d / k) * px, 0, 7); g.stroke(); }
  for (const cell of findCells(grid, f, 20).slice(0, 5)) { g.strokeStyle = '#fff'; g.lineWidth = 1; g.strokeRect(cell.x * px - 5, cell.y * px - 5, 10, 10); }
  g.fillStyle = '#fff'; g.beginPath(); g.arc(hx, hy, 3.5, 0, 7); g.fill(); g.strokeStyle = '#2f7bff'; g.lineWidth = 2; g.stroke();
  g.font = '11px ' + CSS('--mono'); g.fillStyle = 'rgba(10,14,20,.85)'; g.fillRect(6, 6, 196, tp ? 64 : 20);
  g.fillStyle = '#d3dae4'; g.fillText(`${dmy(f.t)} ${hm(f.t)}  RADOLAN`, 12, 20);
  if (tp) { g.fillStyle = '#9aa6b8'; g.fillText(`⚡ ${tp.n10 ? tp.d + ' km · ' + tp.n10 + '/10′' : '–'}`, 12, 35); g.fillText(`Böe ${fi(tp.g)} km/h · R ${fx(tp.rr)} mm/h`, 12, 49); g.fillText(`T ${fx(tp.T)} °C · p ${fx(tp.p)} hPa`, 12, 63); }
}

// ============================================================ Einstellungen
$('btn-settings').addEventListener('click', () => {
  $('s-base').value = cfg.base; $('s-token').value = cfg.token; $('s-demo').checked = cfg.demo; $('s-msg').textContent = ''; $('s-results').innerHTML = '';
  const h = state.demo ? JSON.parse(localStorage.getItem('st.home') || 'null') : state.status?.home;
  $('s-name').value = h?.name || ''; $('s-lat').value = h?.lat ?? ''; $('s-lon').value = h?.lon ?? '';
  $('settings').showModal();
});
const setLoc = (lat, lon, name) => { $('s-lat').value = String(Math.round(lat * 1e5) / 1e5); $('s-lon').value = String(Math.round(lon * 1e5) / 1e5); if (name && !$('s-name').value) $('s-name').value = name; };
$('s-gps').addEventListener('click', () => {
  if (!navigator.geolocation) { $('s-msg').textContent = 'Standortabfrage nicht unterstützt.'; return; }
  $('s-msg').textContent = 'Standort wird ermittelt …';
  navigator.geolocation.getCurrentPosition((p) => { setLoc(p.coords.latitude, p.coords.longitude, 'Zuhause'); $('s-msg').textContent = `Genauigkeit ±${Math.round(p.coords.accuracy)} m`; },
    (e) => { $('s-msg').textContent = 'Standort nicht verfügbar: ' + e.message; }, { enableHighAccuracy: true, timeout: 15000 });
});
$('s-search-btn').addEventListener('click', async () => {
  const q = $('s-search').value.trim(); if (!q) return;
  try {
    const r = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=de`)).json();
    $('s-results').innerHTML = (r.results || []).length ? '' : '<span class="fn">Nichts gefunden</span>';
    for (const o of r.results || []) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = [o.name, o.admin3 || o.admin2, o.admin1, o.country_code].filter(Boolean).join(', ');
      b.addEventListener('click', () => { setLoc(o.latitude, o.longitude, o.name); $('s-results').innerHTML = ''; }); $('s-results').appendChild(b);
    }
  } catch (e) { $('s-msg').textContent = 'Suche fehlgeschlagen: ' + e.message; }
});
$('s-save').addEventListener('click', async () => {
  localStorage.setItem('st.base', $('s-base').value.trim()); localStorage.setItem('st.token', $('s-token').value.trim()); localStorage.setItem('st.demo', $('s-demo').checked ? '1' : '0');
  const lat = parseFloat($('s-lat').value.replace(',', '.')), lon = parseFloat($('s-lon').value.replace(',', '.'));
  const home = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon, name: $('s-name').value.trim() || 'Zuhause' } : null;
  const old = state.status?.home;
  if (home) localStorage.setItem('st.home', JSON.stringify(home));
  if (home && !cfg.demo && (!old || old.lat !== home.lat || old.lon !== home.lon || old.name !== home.name)) {
    try { await api('/api/config', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(home) }); }
    catch (e) { showError('Standort nicht gespeichert: ' + e.message); }
  }
  if (map) { map.remove(); map = null; overlay = null; }
  state.grid = null; state.events = null; load(true);
});
$('s-test').addEventListener('click', async () => {
  try { const r = await (await api('/api/test-notify')).json(); $('s-msg').textContent = r.ok ? 'Gesendet – ntfy-App prüfen.' : 'ntfy nicht konfiguriert.'; } catch (e) { $('s-msg').textContent = e.message; }
});
$('s-refresh').addEventListener('click', () => { $('settings').close(); load(true); });

// ============================================================ Start
let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { drawMeteogram(); if (state.tab === 'profil') renderProfile(); }, 150); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
setInterval(() => { if (!document.hidden && !cfg.demo) load(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !cfg.demo) load(); });
