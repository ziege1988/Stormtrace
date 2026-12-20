import { analyze, LEVELS } from './shared/analysis.js';
import { compassDe } from './shared/env.js';
import { analyzeRadar, decodeBrightSky, rateColor, RADAR_SCALE, RATE } from './shared/radar-core.js';
import { demoSamples, demoEnv, demoRadarGrid } from './shared/demo.js';

const $ = (id) => document.getElementById(id);
const MIN = 60000;
const cfg = {
  get base() { return (localStorage.getItem('st.base') || '').replace(/\/$/, ''); },
  get token() { return localStorage.getItem('st.token') || ''; },
  get demo() { return localStorage.getItem('st.demo') === '1'; },
};
const fmt = (ms) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const dash = (v, unit = '') => (v == null ? '–' : `${String(typeof v === 'number' ? Math.round(v * 10) / 10 : v).replace('.', ',')}${unit}`);

async function api(path) {
  const res = await fetch(`${cfg.base}${path}`, { headers: cfg.token ? { 'x-stormtrace-token': cfg.token } : {} });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || `${path}: HTTP ${res.status}`); }
  return res;
}

// ---------------- Datenbeschaffung ----------------
let state = { status: null, grid: null, demo: false };

async function load(refresh = false) {
  $('error-banner').hidden = true;
  if (cfg.demo) return loadDemo();
  try {
    const status = await (await api(`/api/status${refresh ? '?refresh=1' : ''}`)).json();
    state.status = status; state.demo = false;
    render();
    loadRadar(status).catch((e) => showError('Radar: ' + e.message));
  } catch (e) {
    if (!cfg.base && !localStorage.getItem('st.everConnected')) return loadDemo();
    showError('Keine Verbindung zum Stormtrace-Server: ' + e.message);
  }
}

function loadDemo() {
  const now = Date.now();
  const grid = demoRadarGrid(now, 100);
  const samples = demoSamples(now);
  const env = demoEnv();
  const pre = analyze({ samples, env, now });
  const radar = analyzeRadar(grid, now, { strikeDistKm: pre.lightning.nearest10Km });
  const status = analyze({ samples, env, radar, now, alerts: [{ id: 'demo', event: 'SCHWERES GEWITTER', headline: 'Amtliche UNWETTERWARNUNG vor SCHWEREM GEWITTER (Beispiel)', severity: 'severe', description: 'Beispieltext: Es treten schwere Gewitter mit Sturmböen um 85 km/h, Starkregen um 30 l/m² und Hagel um 3 cm auf.' }] });
  const lh = JSON.parse(localStorage.getItem('st.home') || 'null');
  status.home = lh ? { ...lh, name: `${lh.name} (Demo)` } : { lat: 50.11, lon: 8.68, name: 'Demo-Standort' };
  state = { status, grid, demo: true };
  $('demo-banner').hidden = false;
  render(); drawRadar();
}

async function loadRadar(status) {
  const res = await api('/api/radar?dist=100');
  const grid = await decodeBrightSky(await res.json(), 100);
  state.grid = grid; drawRadar();
}

function showError(msg) { const b = $('error-banner'); b.textContent = msg; b.hidden = false; }

// ---------------- Darstellung ----------------
function render() {
  const s = state.status; if (!s) return;
  $('demo-banner').hidden = !state.demo;
  if (!state.demo) localStorage.setItem('st.everConnected', '1');
  document.documentElement.style.setProperty('--lv', s.color);
  $('place').textContent = s.home?.name || 'Zuhause';
  $('updated').textContent = `Stand ${fmt(s.updated)}`;
  $('level-name').textContent = `${s.emoji} ${s.levelName}`;
  $('headline').textContent = s.headline;
  $('score').textContent = s.score;
  $('gauge-arc').style.strokeDashoffset = String(264 - (264 * s.score) / 100);
  $('levelbar').innerHTML = LEVELS.map((l) => `<div class="${l.level <= s.level && s.level > 0 ? 'on' : ''}" style="--c:${l.color}" title="${l.level}: ${l.name}"></div>`).join('');

  if (s.eta && s.eta.minutes <= 180) {
    $('eta').hidden = false;
    $('eta-clock').textContent = fmt(s.eta.at);
    $('eta-min').textContent = s.eta.minutes <= 0 ? 'jetzt' : `in ${s.eta.minutes} min`;
    $('eta-src').textContent = `Quelle: ${s.eta.source} · Sicherheit ${s.eta.confidence}` + (s.eta.all?.length > 1 ? ` · weitere: ${s.eta.all.slice(1).map((e) => `${e.min} min (${e.source})`).join(', ')}` : '');
  } else $('eta').hidden = true;

  const L = s.lightning, S = s.station;
  $('t-light').textContent = L.active ? `${dash(L.nearest10Km ?? L.nearestKm)} km` : 'keine';
  $('t-light-sub').innerHTML = L.active
    ? `${dash(L.ratePerMin)}/min · ${L.trend}${L.jump ? ' · <b style="color:#ff5252">Blitzsprung!</b>' : ''}<br>10 min: ${L.strikes10} · 30 min: ${L.strikes30} · 60 min: ${L.strikes60}<br>Letzter vor ${L.lastStrikeAgoMin} min${L.allClearInMin ? ` · Entwarnung frühestens in ${L.allClearInMin} min` : ''}`
    : 'keine Blitze in den letzten 30 min (Umkreis 40 km)';

  const mv = s.radar?.motion, sm = s.env?.stormMotion;
  if (L.active && L.approach.speedKmh != null) {
    $('t-move').textContent = L.approach.state;
    $('t-move-sub').innerHTML = `${Math.abs(L.approach.speedKmh)} km/h (Blitzentfernung, Sicherheit ${L.approach.confidence})` + (mv ? `<br>Radarzelle: ${mv.speedKmh} km/h nach ${compassDe(mv.dirToDeg)}` : '') + (sm ? `<br>Höhenwind: aus ${sm.fromName}, ${sm.speedKmh} km/h` : '');
  } else if (sm) {
    $('t-move').textContent = `aus ${sm.fromName}`;
    $('t-move-sub').textContent = `Zellen ziehen erwartet mit ~${sm.speedKmh} km/h nach ${sm.toName} (Höhenwind 850–500 hPa)`;
  } else { $('t-move').textContent = '–'; $('t-move-sub').textContent = ''; }

  $('t-hail').textContent = s.hail.maxCm >= 1 ? `bis ${dash(s.hail.maxCm)} cm` : 'unwahrscheinlich';
  $('t-hail-sub').innerHTML = `${s.hail.label}<br>Wahrscheinlichkeit: ${s.hail.probability}${s.hail.ship != null ? ` · SHIP ${dash(s.hail.ship)}` : ''}${s.hail.hints.length ? '<br>' + s.hail.hints.join(', ') : ''}`;

  $('t-gust').textContent = s.gust.expectedKmh != null ? `bis ${s.gust.expectedKmh} km/h` : '–';
  $('t-gust-sub').innerHTML = `${s.gust.label}<br>Gemessen: ${dash(S.gustKmh, ' km/h')} (10-min-Max ${dash(S.gustMax10, ' km/h')}) aus ${S.windDirName}${s.gust.hints.length ? '<br>' + s.gust.hints.join(', ') : ''}`;

  $('t-rain').textContent = `${dash(S.rainRate)} mm/h`;
  const r = s.radar;
  $('t-rain-sub').innerHTML = `Ereignis ${dash(S.rainEvent, ' mm')} · heute ${dash(S.rainDaily, ' mm')}` + (r?.available ? `<br>Radar: ${r.etaRainMin != null ? `Regen in ${r.etaRainMin} min` : 'kein Regen erwartet (2 h)'}${r.etaHeavyMin != null ? ` · Starkregen in ${r.etaHeavyMin} min` : ''}` : '');

  $('t-station').textContent = `${dash(S.tempC, ' °C')}`;
  $('t-station-sub').innerHTML = `${dash(S.pressHpa, ' hPa')} (3 h: ${S.pressTrend3h > 0 ? '+' : ''}${dash(S.pressTrend3h)}) · ${dash(S.humidity, ' %')}` +
    (S.outflow ? `<br><b style="color:#ff8a65">Böenfront: +${dash(S.pressJump)} hPa, −${dash(S.tempDrop)} °C</b>` : `<br>Δp 15 min ${dash(S.pressJump)} hPa · ΔT 20 min −${dash(S.tempDrop)} °C`) +
    (S.sampleAgeMin != null && S.sampleAgeMin > 5 ? `<br><span style="color:#ffb74d">Stationsdaten ${S.sampleAgeMin} min alt</span>` : '');

  $('reasons').innerHTML = (s.reasons.length ? s.reasons : ['Keine Auffälligkeiten']).map((x) => `<li>${x}</li>`).join('') + (s.errors?.length ? s.errors.map((e) => `<li style="color:#ffb74d">⚠ ${e}</li>`).join('') : '');

  $('alerts-card').hidden = !s.alerts?.length;
  $('alerts').innerHTML = (s.alerts || []).map((a) => `<li><span class="sev">${a.headline || a.event}</span><br><span class="sub">${(a.description || '').slice(0, 400)}</span></li>`).join('');

  const e = s.env;
  $('env').innerHTML = e ? [
    ['Gewitterwahrscheinlichkeit', `${e.probability} % (${e.potentialLabel})`], ['Organisation', e.organisation],
    ['CAPE jetzt / max 12 h', `${e.cape ?? '–'} / ${e.capeMax12} J/kg`], ['Lifted Index (min)', dash(e.liMin12)],
    ['Scherung 0–6 km', `${dash(e.shear06)} m/s`], ['Temperaturgradient 700–500', `${dash(e.lapseRate)} K/km`],
    ['Nullgradgrenze', e.freezingLevel != null ? `${Math.round(e.freezingLevel)} m` : '–'], ['Zugrichtung', e.stormMotion ? `aus ${e.stormMotion.fromName}, ${e.stormMotion.speedKmh} km/h` : '–'],
    ['Böenpotenzial', `${e.gustPotentialKmh} km/h (Modell ${e.gustModelKmh ?? '–'})`], ['Hagelpotenzial', e.hail.label],
    ['Modell-Gewitterstunden', e.thunderHours.length ? e.thunderHours.map((t) => t.slice(-5)).join(', ') : 'keine'], ['CIN', `${e.cin ?? '–'} J/kg`],
  ].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('') : '<div>Keine Prognosedaten</div>';

  drawChart();
  if (map) updateOverlays();
}

// ---------------- Blitzdiagramm ----------------
function drawChart() {
  const c = $('chart'); const s = state.status; if (!s) return;
  const dpr = window.devicePixelRatio || 1; const W = c.clientWidth, H = 180;
  c.width = W * dpr; c.height = H * dpr; const g = c.getContext('2d'); g.scale(dpr, dpr);
  g.clearRect(0, 0, W, H);
  const pad = { l: 34, r: 34, t: 10, b: 22 }; const now = s.updated;
  const X = (t) => pad.l + ((t - (now - 90 * MIN)) / (90 * MIN)) * (W - pad.l - pad.r);
  const Y = (km) => pad.t + (km / 40) * (H - pad.t - pad.b);
  g.font = '10px sans-serif'; g.fillStyle = '#8b95b2'; g.strokeStyle = '#263052';
  for (const km of [0, 10, 20, 30, 40]) { g.beginPath(); g.moveTo(pad.l, Y(km)); g.lineTo(W - pad.r, Y(km)); g.stroke(); g.fillText(`${km} km`, 2, Y(km) + 3); }
  for (let m = 90; m >= 0; m -= 15) g.fillText(m ? `-${m}′` : 'jetzt', X(now - m * MIN) - 8, H - 6);
  // Rate (Balken je 5 min)
  const ev = s.lightning.events || [];
  const bins = Array.from({ length: 18 }, (_, i) => ({ t: now - 90 * MIN + i * 5 * MIN, n: 0 }));
  for (const e of ev) { const i = Math.floor((e.t - (now - 90 * MIN)) / (5 * MIN)); if (bins[i]) bins[i].n += e.n; }
  const maxN = Math.max(5, ...bins.map((b) => b.n));
  g.fillStyle = 'rgba(255,210,63,.18)';
  for (const b of bins) { const h = (b.n / maxN) * (H - pad.t - pad.b); g.fillRect(X(b.t) + 1, H - pad.b - h, X(b.t + 5 * MIN) - X(b.t) - 2, h); }
  g.fillStyle = '#8b95b2'; g.fillText(`${maxN}/5′`, W - pad.r + 4, pad.t + 8);
  // Entfernung
  for (const e of ev) {
    if (e.distKm == null) continue;
    g.beginPath(); g.fillStyle = e.distKm <= 10 ? '#ff5252' : e.distKm <= 20 ? '#ffab40' : '#ffd23f';
    g.arc(X(e.t), Y(e.distKm), Math.min(9, 2.5 + Math.sqrt(e.n)), 0, Math.PI * 2); g.fill();
  }
}

// ---------------- Radar (Leaflet + eigenes Overlay) ----------------
let map, overlay, homeMarker, ringLayer, frameIdx = 0, playing = null;

function initMap(home) {
  map = L.map('map', { zoomControl: true, attributionControl: true }).setView([home.lat, home.lon], 8);
  // OpenStreetMap (kostenlos, ohne Schlüssel), per CSS-Filter dunkel dargestellt
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 13, className: 'basemap-dark', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  homeMarker = L.marker([home.lat, home.lon], { icon: L.divIcon({ className: '', html: '<div class="home-dot"></div>', iconSize: [14, 14] }) }).addTo(map);
  ringLayer = L.layerGroup().addTo(map);
}

function kmToLatLng(home, dxKm, dyKm) {
  return [home.lat + dyKm / 111.32, home.lon + dxKm / (111.32 * Math.cos((home.lat * Math.PI) / 180))];
}

function updateOverlays() {
  const s = state.status; if (!s?.home || !map) return;
  ringLayer.clearLayers();
  for (const km of [10, 20, 40]) {
    L.circle([s.home.lat, s.home.lon], { radius: km * 1000, color: '#5c6b99', weight: 1, fill: false, dashArray: '4 6' }).addTo(ringLayer);
    L.marker(kmToLatLng(s.home, 0, km), { icon: L.divIcon({ className: 'ring-label', html: `${km} km`, iconSize: [40, 12] }) }).addTo(ringLayer);
  }
  const Lg = s.lightning;
  const d = Lg.nearest10Km ?? Lg.nearestKm;
  if (Lg.active && d != null) {
    // Sensor liefert nur die Entfernung -> Ring; Richtung kommt aus der Radar-Fusion
    L.circle([s.home.lat, s.home.lon], { radius: d * 1000, color: '#ffd23f', weight: 3, fill: false, className: 'light-ring' }).addTo(ringLayer);
  }
  const c = s.radar?.stormCell;
  if (c) {
    const rad = (c.bearing * Math.PI) / 180;
    const pos = kmToLatLng(s.home, c.distKm * Math.sin(rad), c.distKm * Math.cos(rad));
    L.marker(pos, { icon: L.divIcon({ className: '', html: `<div class="cell-label">⚡ ${c.matchedLightning ? 'Blitzzelle' : 'Zelle'} · ${c.maxMmH} mm/h</div>`, iconSize: [130, 20], iconAnchor: [0, 30] }) }).addTo(ringLayer);
    const m = s.radar.motion || (s.env?.stormMotion ? { speedKmh: s.env.stormMotion.speedKmh, dirToDeg: s.env.stormMotion.dirToDeg } : null);
    if (m) {
      const r2 = (m.dirToDeg * Math.PI) / 180, len = Math.max(8, m.speedKmh / 2); // Weg in 30 min
      const end = kmToLatLng(s.home, c.distKm * Math.sin(rad) + len * Math.sin(r2), c.distKm * Math.cos(rad) + len * Math.cos(r2));
      L.polyline([pos, end], { color: '#ffd23f', weight: 3 }).addTo(ringLayer);
      L.circleMarker(end, { radius: 4, color: '#ffd23f', fillOpacity: 1 }).bindTooltip('Position in ~30 min').addTo(ringLayer);
    }
  }
}

// Rasterbild erzeugen. Mit Eckkoordinaten (echtes DWD-Raster) wird jedes Pixel in ein
// Längen-/Breitengitter umprojiziert, damit die leichte Drehung des RADOLAN-Gitters stimmt.
function frameCanvas(grid, frame, box) {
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
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const qx = px + ox, qy = py + oy; if (qx < W && qy < H) img.data.set(col, (qy * W + qx) * 4); }
    }
  }
  g.putImageData(img, 0, 0); return cv.toDataURL();
}

const frameCache = new Map();
function showFrame(i) {
  const grid = state.grid, s = state.status; if (!grid || !grid.frames[i]) return;
  frameIdx = i; $('slider').value = String(i);
  const f = grid.frames[i];
  const h = s.home; let sw, ne, box = null;
  if (grid.corners) {
    const c = Object.values(grid.corners);
    box = { w: Math.min(...c.map((p) => p[0])), e: Math.max(...c.map((p) => p[0])), s: Math.min(...c.map((p) => p[1])), n: Math.max(...c.map((p) => p[1])) };
    sw = [box.s, box.w]; ne = [box.n, box.e];
  } else {
    sw = kmToLatLng(h, -grid.home.x - 0.5, -(grid.h - 1 - grid.home.y) - 0.5);
    ne = kmToLatLng(h, grid.w - 1 - grid.home.x + 0.5, grid.home.y + 0.5);
  }
  let url = frameCache.get(f); if (!url) { url = frameCanvas(grid, f, box); frameCache.set(f, url); }
  if (!overlay) overlay = L.imageOverlay(url, [sw, ne], { opacity: 0.85 }).addTo(map);
  else { overlay.setUrl(url); overlay.setBounds(L.latLngBounds(sw, ne)); }
  const fc = f.t > s.updated + 2.5 * MIN;
  const lbl = $('frame-label');
  lbl.textContent = `${fmt(f.t)} ${fc ? `Prognose +${Math.round((f.t - s.updated) / MIN)}′` : 'gemessen'}`;
  lbl.classList.toggle('fc', fc);
}

function drawRadar() {
  const s = state.status, grid = state.grid; if (!s?.home || !grid) return;
  if (!map) initMap(s.home);
  frameCache.clear();
  updateOverlays();
  $('slider').max = String(grid.frames.length - 1);
  // letzter gemessener Frame
  let last = 0; grid.frames.forEach((f, i) => { if (f.t <= s.updated + 2.5 * MIN) last = i; });
  showFrame(last);
  $('legend').innerHTML = RADAR_SCALE.map(([t, c]) => `<span><i style="background:rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})"></i>${String(t).replace('.', ',')}</span>`).join('') + '<span>mm/h</span>';
  const r = s.radar;
  $('radar-info').innerHTML = r?.available
    ? `${r.cells.length} Gewitterkerne (≥ 20 mm/h) im Umkreis · Spitze Prognose am Standort: ${r.peakForecastMmH} mm/h` + (r.stormCell ? `<br>Blitzzelle: ${r.stormCell.distKm} km ${compassDe(r.stormCell.bearing)}, Fläche ${r.stormCell.areaKm2} km²${r.stormCell.matchedLightning ? ' (passt zur gemessenen Blitzentfernung)' : ''}` : '')
    : 'Radar-Auswertung im Server nicht verfügbar – Darstellung nur visuell.';
}

$('slider').addEventListener('input', (e) => { stop(); showFrame(+e.target.value); });
function stop() { if (playing) { clearInterval(playing); playing = null; $('btn-play').textContent = '▶'; } }
$('btn-play').addEventListener('click', () => {
  if (playing) return stop();
  $('btn-play').textContent = '⏸';
  playing = setInterval(() => { const n = state.grid?.frames.length || 1; showFrame((frameIdx + 1) % n); }, 450);
});

// ---------------- Einstellungen ----------------
$('btn-settings').addEventListener('click', () => {
  $('s-base').value = cfg.base; $('s-token').value = cfg.token; $('s-demo').checked = cfg.demo; $('s-msg').textContent = '';
  $('s-results').innerHTML = '';
  const h = state.status?.home || JSON.parse(localStorage.getItem('st.home') || 'null');
  $('s-name').value = h?.name?.replace(/ \(Demo\)$/, '').replace(/^Demo-Standort$/, '') || '';
  $('s-lat').value = h && !/^Demo-Standort$/.test(h.name) ? h.lat : ''; $('s-lon').value = h && !/^Demo-Standort$/.test(h.name) ? h.lon : '';
  $('settings').showModal();
});

const setLoc = (lat, lon, name) => {
  $('s-lat').value = (Math.round(lat * 1e5) / 1e5).toString(); $('s-lon').value = (Math.round(lon * 1e5) / 1e5).toString();
  if (name && !$('s-name').value) $('s-name').value = name;
};
$('s-gps').addEventListener('click', () => {
  if (!navigator.geolocation) { $('s-msg').textContent = 'Standortabfrage wird nicht unterstützt.'; return; }
  $('s-msg').textContent = 'Standort wird ermittelt …';
  navigator.geolocation.getCurrentPosition(
    (p) => { setLoc(p.coords.latitude, p.coords.longitude, 'Zuhause'); $('s-msg').textContent = `Genauigkeit ca. ${Math.round(p.coords.accuracy)} m`; },
    (e) => { $('s-msg').textContent = 'Standort nicht verfügbar: ' + e.message; },
    { enableHighAccuracy: true, timeout: 15000 });
});
$('s-search-btn').addEventListener('click', async () => {
  const q = $('s-search').value.trim(); if (!q) return;
  // Ortssuche über Open-Meteo (kostenlos, nur Ortsname – keine Straßenadresse nötig)
  try {
    const r = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=de`)).json();
    const list = r.results || [];
    $('s-results').innerHTML = list.length ? '' : '<span class="sub">Nichts gefunden</span>';
    for (const o of list) {
      const b = document.createElement('button'); b.type = 'button';
      b.textContent = [o.name, o.admin3 || o.admin2, o.admin1, o.country_code].filter(Boolean).join(', ');
      b.addEventListener('click', () => { setLoc(o.latitude, o.longitude, o.name); $('s-results').innerHTML = ''; });
      $('s-results').appendChild(b);
    }
  } catch (e) { $('s-msg').textContent = 'Suche fehlgeschlagen: ' + e.message; }
});

$('s-save').addEventListener('click', async () => {
  localStorage.setItem('st.base', $('s-base').value.trim());
  localStorage.setItem('st.token', $('s-token').value.trim());
  localStorage.setItem('st.demo', $('s-demo').checked ? '1' : '0');
  const lat = parseFloat($('s-lat').value.replace(',', '.')), lon = parseFloat($('s-lon').value.replace(',', '.'));
  const home = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon, name: $('s-name').value.trim() || 'Zuhause' } : null;
  const old = state.status?.home;
  const changed = home && (!old || Math.abs(old.lat - lat) > 1e-5 || Math.abs(old.lon - lon) > 1e-5 || old.name !== home.name);
  if (home) localStorage.setItem('st.home', JSON.stringify(home));
  if (changed && !state.demo && !cfg.demo) {
    try {
      const res = await fetch(`${cfg.base}/api/config`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cfg.token ? { 'x-stormtrace-token': cfg.token } : {}) }, body: JSON.stringify(home) });
      const j = await res.json();
      if (!res.ok) showError('Standort nicht gespeichert: ' + (j.error || res.status));
    } catch (e) { showError('Standort nicht gespeichert: ' + e.message); }
  }
  if (map && home) { map.remove(); map = null; overlay = null; }
  state.grid = null; load(true);
});
$('s-test').addEventListener('click', async () => {
  try { const r = await (await api('/api/test-notify')).json(); $('s-msg').textContent = r.ok ? 'Gesendet – prüfe die ntfy-App.' : 'ntfy nicht konfiguriert.'; }
  catch (e) { $('s-msg').textContent = e.message; }
});
$('s-refresh').addEventListener('click', () => { $('settings').close(); load(true); });

window.addEventListener('resize', () => drawChart());
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
setInterval(() => { if (!document.hidden) load(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
