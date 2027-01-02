import { windSummary } from './shared/windtext.js';
import { eventName, timingText } from './shared/dwd.js';
import { analyze, LEVELS } from './shared/analysis.js';
import { compassDe, buildProfiles, kinematics, windVector } from './shared/env.js';
import { analyzeRadar, decodeBrightSky, rateColor, RADAR_SCALE, RATE, findCells } from './shared/radar-core.js';
import { demoSamples, demoEnv, demoRadarGrid, demoProfiles, demoHist, demoPhase } from './shared/demo.js';
import { updateEvent, forecastStats } from './shared/archive.js';
import { binOf, BIN } from './shared/hist.js';
import { phaseAtTime, twCorrected, phaseOf, phaseRelevant, stationBias, scaleColor, SNOW_SCALE, SLEET_SCALE } from './shared/phase.js';
import { strikeEvents } from './shared/analysis.js';
import { rotationEstimate, paramClass } from './shared/storm.js';
import { RECORD_TILES } from './shared/records.js';

// ============================================================ Grundlagen
const $ = (id) => document.getElementById(id);
const MIN = 60000;
// Widget-Modus (?widget=1): nur das Sonar-Radar, z. B. als Mac-Schreibtisch-Widget (Übersicht). token/range/sweep per URL
const QS = new URLSearchParams(location.search);
const WIDGET = QS.has('widget');
// Kein Zoomen wie in einer echten App (Pinch und Doppeltipp)
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
let lastTap = 0;
document.addEventListener('touchend', (e) => { const t = Date.now(); if (t - lastTap < 300 && !e.target.closest('input,select,textarea,button')) e.preventDefault(); lastTap = t; }, { passive: false });
if (WIDGET) document.documentElement.classList.add('widget');
// Tablet-Modus (?tablet=1): Querformat-Dashboard ohne Push, z. B. als Webseiten-Karte in Home Assistant (Fire HD 10)
const TABLET = QS.has('tablet') && !WIDGET;
if (TABLET) document.documentElement.classList.add('tablet');
const cfg = {
  get base() { return (QS.get('base') || localStorage.getItem('st.base') || '').replace(/\/$/, ''); },
  get token() { return QS.get('token') || localStorage.getItem('st.token') || ''; },
  get demo() { return QS.has('demo') || (!WIDGET && !QS.has('tablet') && localStorage.getItem('st.demo') === '1'); },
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

const state = { status: null, grid: null, samples: [], log: [], events: null, eventCache: new Map(), demo: false, tab: 'live', records: null, gridT: 0, radarView: null };

// ============================================================ Daten laden
async function load(refresh = false) {
  $('error-banner').hidden = true;
  if (cfg.demo) return loadDemo();
  try {
    state.status = await (await api(`/api/status${refresh ? '?refresh=1' : ''}`)).json();
    state.demo = false; localStorage.setItem('st.everConnected', '1');
    const hist = await (await api('/api/history')).json().catch(() => ({}));
    state.samples = hist.samples || []; state.log = hist.log || [];
    if (TABLET && (!state.hist || Date.now() - state.histT > 5 * MIN)) { state.hist = await (await api('/api/hist')).json().catch(() => state.hist); state.histT = Date.now(); }
    loadPhase();
    render();
    if (!state.grid || Date.now() - state.gridT > 4 * MIN) loadRadar().catch((e) => showError('Radar: ' + e.message));
    if (state.tab === 'archiv') loadEvents();
    loadRecords();
  } catch (e) {
    if (WIDGET) { // im Widget nie still auf die Demo ausweichen
      $('wline').innerHTML = `<div class="w1"><b>Keine Verbindung</b></div><div class="w2">${/401|unauthorized/i.test(e.message) ? 'App-Passwort (TOKEN) im Widget prüfen' : esc(e.message)}</div>`;
      return;
    }
    if (TABLET) { // im Tablet-Modus nie still auf die Demo ausweichen
      if (/401|unauthorized|token/i.test(e.message)) return askTabletToken();
      return showError('Keine Verbindung zum Stormtrace-Server: ' + e.message);
    }
    if (!cfg.base && !localStorage.getItem('st.everConnected')) return loadDemo();
    showError('Keine Verbindung zum Stormtrace-Server: ' + e.message);
  }
}

// Schnee/Schneeregen im Radar: Raster nur an kalten Tagen holen (Station unter 10 °C), alle 30 min
function loadPhase() {
  const t = state.status?.station?.tempC;
  if (t == null || t >= 12) { if (state.phase) { state.phase = null; frameCache.clear(); } return; }
  if (t >= 10 || (state.phase && Date.now() - state.phaseT < 30 * MIN) || state.phaseLoading) return;
  state.phaseLoading = true;
  api('/api/phase').then((r) => r.json()).then((ph) => { if (ph?.tw) { state.phase = ph; state.phaseT = Date.now(); frameCache.clear(); render(); } })
    .catch(() => {}).finally(() => { state.phaseLoading = false; });
}

async function loadRadar() {
  const j = await (await api('/api/radar?dist=100')).json();
  state.grid = await decodeBrightSky(j, 100); state.gridT = Date.now();
  render();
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
  const status = analyze({ samples, env, radar, now, alerts: [{ id: 'demo', event: 'SCHWERES GEWITTER', headline: 'Amtliche UNWETTERWARNUNG vor SCHWEREM GEWITTER (Beispiel)', severity: 'severe', description: 'Beispiel: schwere Gewitter mit Sturmböen um 85 km/h, Starkregen um 30 l/m² und Hagel um 3 cm.', onset: new Date(now - 30 * 60000).toISOString(), expires: new Date(now + 3 * 3600000).toISOString() }, { id: 'demo2', event: 'VORABINFORMATION UNWETTER VOR SCHWEREM GEWITTER', headline: 'Vorabinformation (Beispiel)', severity: 'severe', urgency: 'future', description: 'Beispiel: Ab morgen Nachmittag sind schwere Gewitter mit Hagel möglich.', onset: new Date(now + 17 * 3600000).toISOString(), expires: new Date(now + 23 * 3600000).toISOString() }] });
  status.home = demoHome();
  state.phase = QS.has('snow') ? demoPhase(status.home, now) : null;
  status.event = { id: 'live', start: now - 52 * MIN, strikesTotal: 365, peakLevel: status.level, frames: 11 };
  Object.assign(state, { status, grid, samples, demo: true, log: [
    { t: now - 50 * MIN, title: '🟠 Gewitter in der Region: Blitze in 39 km', priority: 3 },
    { t: now - 24 * MIN, title: '🟠 Gewitter in der Nähe: Blitze in 15 km · nähert sich', priority: 4 },
    { t: now - 8 * MIN, title: '⚡ Gewitter verstärkt sich rasch', priority: 4 },
    { t: now - 4 * MIN, title: '🔴 Unwettergefahr: Blitze in 9 km · Ankunft ~20 min', priority: 5 },
    { t: now - 2 * MIN, title: '🌪 Böenfront erreicht dich', priority: 5 },
  ] });
  if (!state.events) state.events = demoArchive(now);
  if (TABLET) state.hist = demoHist(now);
  render();
  if (state.tab === 'archiv') renderArchive();
  loadRecords();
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

// Tablet: App-Passwort einmal direkt eingeben, wird auf diesem Gerät gespeichert (keine Sonderzeichen-Probleme in der Adresse)
function askTabletToken() {
  const b = $('error-banner');
  if (b.querySelector('#tv-pw')) return;
  b.hidden = false;
  b.innerHTML = `<b>App-Passwort eingeben</b> (wird nur auf diesem Gerät gespeichert)${QS.has('token') ? ' – bitte zuerst <code>&token=…</code> aus der Adresse in Home Assistant entfernen' : ''}:
    <input id="tv-pw" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" style="margin:0 6px;padding:4px 8px;min-width:220px">
    <button id="tv-pw-ok" style="padding:4px 12px">Verbinden</button>
    <span id="tv-pw-msg" class="dim"></span>`;
  const go = async () => {
    const v = $('tv-pw').value.trim(); if (!v) return;
    $('tv-pw-msg').textContent = 'prüfe …';
    const r = await fetch(`${cfg.base}/api/status`, { headers: { 'x-stormtrace-token': v } }).catch(() => null);
    if (r && r.ok) { localStorage.setItem('st.token', v); localStorage.setItem('st.everConnected', '1'); location.reload(); }
    else $('tv-pw-msg').textContent = r && r.status === 401 ? 'Passwort falsch' : 'Server nicht erreichbar';
  };
  $('tv-pw-ok').addEventListener('click', go);
  $('tv-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
}
function showError(msg) { const b = $('error-banner'); b.textContent = msg; b.hidden = false; }

// ============================================================ Tabs
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
function setTab(t) {
  state.tab = t;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('on', s.id === `tab-${t}`));
  if (t === 'live') { render(); if (map) setTimeout(() => { map.invalidateSize(); fitRange(); }, 50); }
  if (t === 'profil') renderProfile();
  if (t === 'archiv') { if (state.events == null || !state.demo) loadEvents(); else renderArchive(); }
}

// ============================================================ LIVE
const C6 = (key, val, unit = '', sub = '', cls = '') => `<div class="${cls}"><div class="k">${key}</div><div class="v">${val}${unit ? `<small>${unit}</small>` : ''}</div><div class="s">${sub || '&nbsp;'}</div></div>`;
const PCOL = ['#4caf50', '#c0ca33', '#ffb300', '#ff5722', '#e040fb'];
const ROTCOL = ['#7c8797', '#e8d33a', '#ff9800', '#ff3d3d'];

function render() {
  const s = state.status; if (!s) return;
  $('demo-banner').hidden = !state.demo;
  document.documentElement.style.setProperty('--lv', s.color);
  $('place').textContent = s.home?.name || '–';
  $('coords').textContent = s.home ? `${fx(s.home.lat, 3)}N ${fx(s.home.lon, 3)}E` : '–';
  $('updated').textContent = hm(s.updated);
  $('chip').textContent = `L${s.level}`; $('chip').style.background = s.color;
  $('sb-lv').textContent = `STUFE ${s.level}`; $('sb-name').textContent = s.levelName;
  $('sb-head').textContent = s.level > 0 ? '· ' + s.headline : ''; $('sb-idx').textContent = s.score;
  $('dwd').hidden = !s.alerts?.length;
  $('dwd').innerHTML = (s.alerts || []).map((a) => `<div class="${a.phase === 'upcoming' || a.pre ? 'pre' : ''}"><b>${a.pre ? 'DWD-VORABINFO' : a.phase === 'upcoming' ? 'DWD · ANGEKÜNDIGT' : 'DWD'} · ${esc(eventName(a))}</b> <span class="mono">${esc(timingText(a, Date.now(), 'Europe/Berlin'))}</span>${a.description ? `<div class="dd">${esc(a.description)}</div>` : ''}</div>`).join('');
  if (state.tab !== 'live') return;
  state.radarView = state.grid ? enrichRadar(analyzeRadar(state.grid, s.updated, { strikeDistKm: s.lightning.nearest10Km }), s) : s.radar;
  renderWarn(s); renderNow(s); renderArrival(s); renderParams(s); renderWindProfile();
  renderMore(s);
  drawRadar();
  if (TABLET) renderTablet(s);
}

function enrichRadar(r, s) {
  if (!r?.cells) return r;
  for (const c of r.cells) c.rotation = rotationEstimate(c, s.env, { jump: s.lightning.jump });
  return r;
}

// ---- Zusammenfassende Warnung
function renderWarn(s) {
  const w = s.summary; if (!w) { $('warnbox').hidden = true; return; }
  $('warnbox').hidden = false;
  $('warnbox').innerHTML = `<div class="wt">${esc(w.title)}${s.home?.name ? ` · ${esc(s.home.name)}` : ''}<span>Stand ${hm(s.updated)}</span></div><p>${esc(w.text)}</p>` +
    (w.advice?.length ? `<ul>${w.advice.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : '') +
    `<div class="src">Automatisch aus Station, Radar und Modell erstellt – keine amtliche Warnung.</div>`;
}

// ---- Aktuell (Station): nur das Wesentliche
function renderNow(s) {
  const st = s.station, L0 = s.lightning, near = L0.nearest10Km ?? L0.nearestKm;
  $('age').textContent = st.sampleAgeMin != null ? `vor ${st.sampleAgeMin} min · ${st.source || ''}` : '';
  $('now').innerHTML = [
    L0.active
      ? C6('Blitz', fi(near), 'km', `${fx(L0.ratePerMin)}/min · ${L0.trend}`, near <= 10 ? 'hot' : near <= 20 ? 'warm' : '')
      : C6('Letzter Blitz', st.lastStrikeKm != null ? fi(st.lastStrikeKm) : '–', st.lastStrikeKm != null ? 'km' : '', st.lastStrikeAt ? `${agoText(st.lastStrikeAt)}${st.strikesToday ? ` · heute ${st.strikesToday}` : ''}` : 'noch keiner erfasst'),
    C6('Böe', fi(st.gustKmh), 'km/h', `Ø ${fi(st.windKmh)} ${st.windDirName || ''} · 10′ max ${fi(st.gustMax10)}`, (st.gustMax10 ?? 0) >= 60 ? 'hot' : (st.gustMax10 ?? 0) >= 40 ? 'warm' : ''),
    C6('Regen', fx(st.rainRate), 'mm/h', `${st.raining ? '<b>regnet</b> · ' : ''}1 h ${fx(st.rain1h)} · heute ${fx(st.rainDaily)} mm`, (st.rain1h ?? 0) >= 25 || (st.rainRate ?? 0) >= 25 ? 'hot' : (st.rain1h ?? 0) >= 15 || (st.rainRate ?? 0) >= 10 ? 'warm' : ''),
    C6('Temperatur', fx(st.tempC), '°C', [st.feelsC != null ? `gefühlt ${fx(st.feelsC)}` : '', st.tempDrop >= 1 ? `20′ −${fx(st.tempDrop)} K` : ''].filter(Boolean).join(' · ') || '20′ stabil', st.tempDrop >= 3 ? 'warm' : ''),
    C6('Luftdruck', fx(st.pressHpa), 'hPa', `3 h ${st.pressTrend3h > 0 ? '+' : ''}${fx(st.pressTrend3h)}${st.pressJump >= 0.5 ? ` · 15′ +${fx(st.pressJump)}` : ''}`, st.outflow ? 'hot' : st.pressJump >= 1.2 ? 'warm' : ''),
    C6('Taupunkt', fx(st.dewC), '°C', `rF ${fi(st.humidity)} %${st.muggy ? ` · ${st.muggy.label}` : ''}`, st.muggy?.lvl >= 2 ? 'hot' : st.muggy?.lvl >= 1 ? 'warm' : ''),
    C6('UV-Index', st.uvi != null ? fx(st.uvi, st.uvi < 10 ? 1 : 0) : '–', '', uvLabel(st.uvi), st.uvi >= 8 ? 'hot' : st.uvi >= 6 ? 'warm' : ''),
    C6('Globe', fx(st.bgtC), '°C', st.wbgtC != null ? `WBGT ${fx(st.wbgtC)} · Hitze ${st.heat?.label}` : 'Strahlungstemp.', st.heat?.lvl >= 3 ? 'hot' : st.heat?.lvl >= 2 ? 'warm' : ''),
    C6('Sonne', fi(st.solar), 'W/m²', st.solarDrop ? `<b>Einbruch −${st.solarDrop.pct} %</b>` : 'Strahlung', st.solarDrop ? 'warm' : ''),
    // nur im Tablet-Modus (füllt das 5 × 2-Raster)
    TABLET ? C6('Luftfeuchte', fi(st.humidity), '%', st.tempC != null && st.dewC != null ? `Spread ${fx(st.tempC - st.dewC)} K · Basis ~${fi(Math.max(0, 125 * (st.tempC - st.dewC)))} m` : '', '') : '',
  ].join('');
}

// „18–26“ bzw. „12“, wenn die Spanne schmal ist
const etaRange = (e) => (e.lo != null && e.hi - e.lo >= 3 && e.minutes > 0 ? `${e.lo}–${e.hi}` : String(e.minutes));
const uvLabel = (u) => (u == null ? '–' : u >= 11 ? 'extrem' : u >= 8 ? 'sehr hoch' : u >= 6 ? 'hoch' : u >= 3 ? 'mäßig' : 'niedrig');
// „vor 12 min“, „heute 14:05“, „gestern 18:40“, „am 31.08.“
function agoText(t) {
  const m = Math.round((Date.now() - t) / MIN);
  if (m < 60) return `vor ${Math.max(1, m)} min`;
  const d = new Date(t), today = new Date(); const y = new Date(today - 864e5);
  if (d.toDateString() === today.toDateString()) return `heute ${hm(t)}`;
  if (d.toDateString() === y.toDateString()) return `gestern ${hm(t)}`;
  return `am ${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear() !== today.getFullYear() ? d.getFullYear() : ''}`;
}

// ---- Ankunft
function renderArrival(s) {
  const L0 = s.lightning, near = L0.nearest10Km ?? L0.nearestKm, e = s.env, rv = state.radarView;
  const sc = rv?.cells?.find((c) => c.storm) || null;
  const mv = sc?.motion || s.radar?.motion;
  const eta = s.eta && s.eta.minutes <= 180 ? s.eta : null;
  let head;
  if (eta) {
    head = `<div class="arr-main"><span class="arr-min">${eta.minutes <= 0 ? 'jetzt' : etaRange(eta)}<small>${eta.minutes <= 0 ? '' : 'min'}</small></span>
      <span class="arr-sub">Ankunft ca. <b>${hm(eta.at)}</b>${eta.lo != null && eta.hi > eta.lo ? ` <span class="dim">(${hm(Date.now() + eta.lo * MIN)}–${hm(Date.now() + eta.hi * MIN)})</span>` : ''}${sc ? ` · aus <b>${compassDe(sc.bearing)}</b>` : ''}${mv ? ` · Zug <b>${mv.speedKmh} km/h</b> → ${compassDe(mv.dirToDeg)}` : ''}<br>Sicherheit ${eta.confidence} · ${esc(eta.source)}${eta.learned ? ' · <b>aus deinen Gewittern korrigiert</b>' : ''}</span></div>`;
  } else if (L0.active) {
    const miss = mv?.missKm != null && mv.missKm > 5 ? ` · Zugbahn verfehlt dich um ~${mv.missKm} km` : '';
    head = `<div class="arr-quiet">Gewitter in ${fi(near)} km – ${L0.approach.state}</div><div class="arr-sub">Keine Ankunft berechenbar${miss}.</div>`;
  } else {
    head = `<div class="arr-quiet">Kein Gewitter im Anmarsch</div><div class="arr-sub">${e ? `Gewitterpotenzial heute <b>${e.potentialLabel}</b> (${e.probability} %)${e.thunderHours?.length ? ` · am ehesten ${e.thunderHours.slice(0, 3).join(', ')}` : ''}` : 'Keine Modelldaten'}</div>`;
  }
  const active = eta || L0.active;
  const g = s.gust, hl = s.hail, rot = sc?.rotation;
  const rain = Math.max(rv?.peakForecastMmH ?? 0, active ? sc?.maxMmH ?? 0 : 0);
  $('arrival').innerHTML = `<div class="ph">${active ? 'Ankunft Gewitter' : 'Ausblick'} <span class="ph-r">${active ? 'Erwartung bei Durchzug' : 'Potenzial laut Modell'}</span></div>${head}
    <div class="expect">
      ${C6('Böen bis', fi(g.expectedKmh), 'km/h', g.label)}
      ${C6('Hagel', hl.maxCm >= 1 ? '≤ ' + fx(hl.maxCm) : '< 1', 'cm', `Wahrsch. ${hl.probability}`)}
      ${C6('Regen bis', rain ? fi(rain) : '–', rain ? 'mm/h' : '', rv?.etaHeavyMin != null ? `Starkregen in ${rv.etaHeavyMin}′` : rv?.etaRainMin != null ? `Regen in ${rv.etaRainMin}′` : 'Radar-Nowcast 2 h')}
      ${C6('Blitze', active ? fx(L0.ratePerMin) : e ? e.probability : '–', active ? '/min' : '%', active ? `${L0.strikes10} in 10′${L0.jump ? ' · SPRUNG' : ''}` : 'Gewitter-Wahrsch.')}
      ${C6('Rotation', rot ? rot.label : '–', '', rot ? `Verdacht ${rot.score}/100${rot.sense === 'antizyklonal' && rot.level ? ' · LM' : ''}` : 'keine Zelle')}
      ${C6('Intensität', s.score, '/100', `Stufe ${s.level} · ${s.levelName}`)}
    </div>`;
}

// ---- Stormchaser-Parameter
function renderParams(s) {
  const p = s.chaser;
  if (!p) { $('params').innerHTML = '<div style="grid-column:1/-1"><div class="s">Keine Modelldaten</div></div>'; return; }
  const P = (key, label, v, unit, sub, dec = 0) => {
    const c = paramClass(key, v);
    return `<div style="${c >= 0 ? `--pc:${PCOL[c]}` : ''}"><div class="k">${label}</div><div class="v">${v == null ? '–' : fx(v, dec)}${unit ? `<small>${unit}</small>` : ''}</div><div class="s">${sub || '&nbsp;'}</div></div>`;
  };
  const rm = p.bunkersRM, mw = p.meanWind;
  $('params').innerHTML = [
    P('cape', 'MLCAPE', p.mlCape ?? p.cape, 'J/kg', p.sbCape != null ? `Boden ${fi(p.sbCape)}` : `jetzt ${fi(p.capeNow)}`),
    P('cape', 'MUCAPE', p.muCape, 'J/kg', p.muElevated && p.muCape >= 100 ? '<b>abgehoben</b>' : 'labilste'),
    P('cape', 'CAPE Stat.', p.capeLocal, 'J/kg', p.capeLocalMl != null ? `ML ${fi(p.capeLocalMl)}` : 'Messung'),
    P('li', 'LI', p.li, '', 'Lifted Index', 1),
    P('cin', 'CIN', p.cin, 'J/kg', 'Deckel'),
    P('lapse', 'Lapse 7–5', p.lapse, 'K/km', '700–500 hPa', 1),
    P('shear06kn', 'BS 0–6', p.shear06kn, 'kn', 'Bulk Shear'),
    P('shear01kn', 'BS 0–1', p.shear01kn, 'kn', 'bodennah'),
    P('srh03', 'SRH 0–3', p.srh03, 'm²/s²', 'Helizität'),
    P('srh01', 'SRH 0–1', p.srh01, 'm²/s²', 'Helizität'),
    P('scp', 'SCP', p.scp, '', 'Superzellen', 1),
    P('stp', 'STP', p.stp, '', 'Tornado', 1),
    P('ship', 'SHIP', p.ship, '', 'großer Hagel', 1),
    P('dcape', 'DCAPE', p.dcape, 'J/kg', p.gustDcape ? `Böen ~${p.gustDcape}` : 'Fallwinde'),
    P('lcl', 'LCL', p.lcl, 'm', 'Wolkenbasis'),
    P('', 'Nullgrad', p.freezing, 'm', 'ü. NN'),
    P('', 'WBZ', p.wbz, 'm', p.wbz == null ? 'Feuchtkugel-0°' : p.wbz > 3500 ? 'Hagel schmilzt' : p.wbz < 1500 ? 'kleiner Hagel' : 'Hagel bleibt'),
    P('pwat', 'PWAT', p.pwat, 'mm', p.rainPot ? `Regen ${p.rainPot.label}` : 'Wasserdampf'),
    P('', 'Corfidi ↑', p.corfUp, 'km/h', p.corfUp != null && p.corfUp <= 10 ? '<b>Nachbildung!</b>' : 'Nachbildung'),
    P('', 'Zug RM', rm?.speedKmh, 'km/h', rm ? `→ ${rm.toName} (Bunkers)` : ''),
    P('', 'Mittelwind', mw?.speedKmh, 'km/h', mw ? `→ ${mw.toName} 0–6 km` : ''),
    P('', 'Gewitter', p.probability, '%', p.organisation),
  ].join('');
}

// ---- Details
function renderMore(s) {
  $('reasons').innerHTML = (s.reasons.length ? s.reasons : ['Keine Auffälligkeiten']).map((x) => `<li><span class="t">›</span>${esc(x)}</li>`).join('') +
    (s.errors || []).map((x) => `<li style="color:#e8a05a"><span class="t">!</span>${esc(x)}</li>`).join('');
  const sent = [...(state.log || [])].reverse().slice(0, 8);
  $('sent').innerHTML = sent.length ? sent.map((m) => `<li><span class="t">${hm(m.t)}</span><span class="p" style="color:${['', '#7c8797', '#7c8797', '#e8b33a', '#ef6c00', '#ff5252'][m.priority] || '#7c8797'}">P${m.priority}</span><span>${esc(m.title)}</span></li>`).join('') : '<li><span class="t">–</span>keine</li>';
  const cells = state.radarView?.cells || [];
  $('cells').innerHTML = '<thead><tr><th>Zelle</th><th>Dist</th><th>Peilung</th><th>Kern mm/h</th><th>km²</th><th>Zug</th><th>Rotation</th></tr></thead><tbody>' +
    (cells.length ? cells.map((c, i) => `<tr class="${c.storm ? 'hl' : ''}"><td>${c.lightning ? '⚡' : c.storm ? '◆' : i + 1}</td><td>${c.distKm} km</td><td>${c.bearing}° ${compassDe(c.bearing)}</td><td>${c.maxMmH}</td><td>${c.areaKm2}</td><td>${c.motion ? `${c.motion.speedKmh} km/h → ${compassDe(c.motion.dirToDeg)}${c.motion.estimated ? ' ~' : ''}` : '–'}</td><td>${c.rotation ? `${c.rotation.label} (${c.rotation.score})` : '–'}</td></tr>`).join('') : '<tr><td colspan="7">keine Zellen ≥ 20 mm/h im Umkreis</td></tr>') + '</tbody>';
  if ($('more').open) drawMeteogram();
}
$('more').addEventListener('toggle', () => { if ($('more').open) drawMeteogram(); });

// ============================================================ SONAR-RADAR
let map, overlay, frameIdx = 0, playing = null, range = +(QS.get('range') || localStorage.getItem('st.range') || 50);
const frameCache = new Map();
const SWEEP_MS = 5000;
const kmToLatLng = (h, dx, dy) => [h.lat + dy / 111.32, h.lon + dx / (111.32 * Math.cos((h.lat * Math.PI) / 180))];

function initMap(h) {
  map = L.map('map', { zoomControl: false, attributionControl: true, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, zoomSnap: 0, tap: false, inertia: false });
  map.attributionControl.setPosition('topright');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 13, className: 'basemap-dark', attribution: '© OpenStreetMap · DWD' }).addTo(map);
  map.attributionControl.setPrefix(false);
  fitRange();
  if (!initMap.once) { initMap.once = true; new ResizeObserver(() => { if (map) { map.invalidateSize(); fitRange(); } }).observe($('sonar')); requestAnimationFrame(sweepLoop); }
}

function fitRange() {
  const h = state.status?.home; if (!map || !h) return;
  const R = range * 1.1;
  map.fitBounds([kmToLatLng(h, -R, -R), kmToLatLng(h, R, R)], { padding: [0, 0], animate: false });
  map.setView([h.lat, h.lon], map.getZoom(), { animate: false });
  drawScope();
}
document.querySelectorAll('#ranges button').forEach((b) => b.addEventListener('click', () => {
  range = +b.dataset.r; localStorage.setItem('st.range', String(range));
  document.querySelectorAll('#ranges button').forEach((x) => x.classList.toggle('on', x === b));
  fitRange();
}));
document.querySelectorAll('#ranges button').forEach((x) => x.classList.toggle('on', +x.dataset.r === range));
['lyr-tracks', 'lyr-light'].forEach((id) => $(id).addEventListener('change', drawScope));
$('lyr-sweep').addEventListener('change', (e) => { $('sweep').classList.toggle('off', !e.target.checked); localStorage.setItem('st.sweep', e.target.checked ? '1' : '0'); });
$('lyr-sweep').checked = QS.has('sweep') ? QS.get('sweep') !== '0' : TABLET ? false : localStorage.getItem('st.sweep') !== '0'; $('sweep').classList.toggle('off', !$('lyr-sweep').checked);

// Bildschirmposition (px im Sonar) für km Ost/Nord
function P(e, n) {
  const h = state.status.home, p = map.latLngToContainerPoint(kmToLatLng(h, e, n));
  return [p.x, p.y];
}

let blips = [];
function drawScope() {
  const s = state.status, svg = $('scope'); if (!s?.home || !map) return;
  const W = $('sonar').clientWidth, H = $('sonar').clientHeight; if (!W) return;
  const tiny = W < 300; // kleines Widget: nur das Nötigste beschriften
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const [cx, cy] = P(0, 0), Rpx = Math.abs(P(0, range)[1] - cy), kpx = Rpx / range;
  const G = '#3dffa0';
  const sw = $('sweep'); Object.assign(sw.style, { left: `${cx - Rpx}px`, top: `${cy - Rpx}px`, width: `${2 * Rpx}px`, height: `${2 * Rpx}px` });
  let o = `<defs><radialGradient id="vig" cx="50%" cy="50%" r="50%"><stop offset="70%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity=".45"/></radialGradient>
    <marker id="ah" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="context-stroke"/></marker></defs>`;
  // Außenbereich abdunkeln, Vignette
  o += `<path d="M0 0H${W}V${H}H0Z M${cx - Rpx} ${cy}a${Rpx} ${Rpx} 0 1 0 ${2 * Rpx} 0a${Rpx} ${Rpx} 0 1 0 ${-2 * Rpx} 0Z" fill="#010304" fill-opacity=".9" fill-rule="evenodd"/>`;
  o += `<circle cx="${cx}" cy="${cy}" r="${Rpx}" fill="url(#vig)"/>`;
  // Entfernungsringe
  const step = { 25: 5, 50: 10, 100: 20 }[range] || range / 5;
  for (let km = step; km <= range + 0.1; km += step) {
    const r = km * kpx, last = km >= range - 0.1;
    o += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${G}" stroke-opacity="${last ? 0.75 : 0.28}" stroke-width="${last ? 1.5 : 1}"/>`;
    if (!tiny) o += `<text x="${cx + r * 0.707 + 3}" y="${cy - r * 0.707 - 3}" class="sc-t" fill="${G}" fill-opacity=".8">${km}</text>`;
  }
  // Fadenkreuz und Peilstriche
  for (const a of [0, 45, 90, 135]) { const r = (a * Math.PI) / 180, dx = Math.sin(r) * Rpx, dy = Math.cos(r) * Rpx; o += `<line x1="${cx - dx}" y1="${cy + dy}" x2="${cx + dx}" y2="${cy - dy}" stroke="${G}" stroke-opacity="${a % 90 ? 0.1 : 0.2}"/>`; }
  for (let a = 0; a < 360; a += 5) {
    const r = (a * Math.PI) / 180, l = a % 30 === 0 ? 10 : a % 10 === 0 ? 6 : 3, sx = Math.sin(r), sy = -Math.cos(r);
    o += `<line x1="${cx + sx * Rpx}" y1="${cy + sy * Rpx}" x2="${cx + sx * (Rpx - l)}" y2="${cy + sy * (Rpx - l)}" stroke="${G}" stroke-opacity=".8"/>`;
    if (a % (tiny ? 90 : 30) === 0) {
      const lab = { 0: 'N', 90: 'O', 180: 'S', 270: 'W' }[a] ?? String(a).padStart(3, '0');
      o += `<text x="${cx + sx * (Rpx - 20)}" y="${cy + sy * (Rpx - 20) + 3.5}" text-anchor="middle" class="sc-t${a % 90 ? '' : ' sc-c'}" fill="${G}">${lab}</text>`;
    }
  }
  const L0 = s.lightning, d = L0.nearest10Km ?? L0.nearestKm;
  // Blitzring der Station (Entfernung ohne Richtung)
  if (L0.active && d != null && d <= range && $('lyr-light').checked)
    o += `<circle cx="${cx}" cy="${cy}" r="${d * kpx}" fill="none" stroke="#ffd84a" stroke-width="2" stroke-dasharray="6 4" class="pulse"/>`;
  // Zellen: Zugbahn (Vergangenheit + 60 min), Rotationsanzeige
  blips = [];
  o += `<clipPath id="cc"><circle cx="${cx}" cy="${cy}" r="${Rpx}"/></clipPath><g clip-path="url(#cc)">`;
  let nCor = 0;
  const cells = (state.radarView?.cells || []).filter((c) => Math.hypot(c.e, c.n) <= range * 1.05);
  for (const c of cells) {
    const [x, y] = P(c.e, c.n), m = c.motion;
    const col = c.maxMmH >= 100 ? '#ff4df0' : c.maxMmH >= 60 ? '#ff3d3d' : c.maxMmH >= 35 ? '#ff9800' : '#ffd84a';
    if ($('lyr-tracks').checked) {
      // Vergangene Positionen: verblassende Punkte
      (c.past || []).forEach((q, j) => { const [px, py] = P(q.e, q.n); o += `<circle cx="${px}" cy="${py}" r="${2.6 - j * 0.5}" fill="#cfd8e3" fill-opacity="${0.75 - j * 0.2}"/>`; });
      const corridor = c.storm || (nCor < 1 && ((c.rotation?.level || 0) >= 3 || (c.maxMmH >= 60 && (c.motion?.closingKmh ?? 0) > 0)));
      if (corridor && !c.storm) nCor++;
      if (m && m.speedKmh >= 5 && !corridor) {
        const [ex, ey] = P(c.e + (m.u * 60) / 60, c.n + (m.v * 60) / 60);
        o += `<line x1="${x}" y1="${y}" x2="${ex}" y2="${ey}" stroke="#cfd8e3" stroke-opacity=".45" stroke-width="1" stroke-dasharray="2 3"/>`;
        for (const min of [30, 60]) { const [tx, ty] = P(c.e + (m.u * min) / 60, c.n + (m.v * min) / 60); o += `<circle cx="${tx}" cy="${ty}" r="1.8" fill="#cfd8e3" fill-opacity=".6"/>`; }
      }
      if (m && m.speedKmh >= 5 && corridor) {
        // Zugkorridor: weiche Form mit runder Front, Verlauf nach vorn, Zeitbögen und Chevrons
        const ux = m.u / m.speedKmh, uy = m.v / m.speedKmh, r0 = Math.max(2, Math.min(7, Math.sqrt((c.areaKm2 || 10) / Math.PI)));
        const hwAt = (min) => r0 + ((m.speedKmh * min) / 60) * 0.14;
        const at = (min, side) => { const d = (m.speedKmh * min) / 60, hw = hwAt(min); return P(c.e + ux * d + side * uy * hw, c.n + uy * d - side * ux * hw); };
        const ctr = (min) => P(c.e + (ux * m.speedKmh * min) / 60, c.n + (uy * m.speedKmh * min) / 60);
        const Lp = [], Rp = []; for (let t = 0; t <= 60; t += 5) { Lp.push(at(t, -1)); Rp.push(at(t, 1)); }
        const pt = (p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
        const dEnd = m.speedKmh, back = P(c.e - ux * r0 * 1.3, c.n - uy * r0 * 1.3), front = P(c.e + ux * (dEnd + hwAt(60) * 0.7), c.n + uy * (dEnd + hwAt(60) * 0.7));
        const d = `M${pt(Rp[0])} Q${pt(back)} ${pt(Lp[0])} L${Lp.slice(1).map(pt).join(' L')} Q${pt(front)} ${pt(Rp[12])} L${Rp.slice(0, 12).reverse().map(pt).join(' L')} Z`;
        const [gx2, gy2] = ctr(60), gid = `cg${Math.round(x)}_${Math.round(y)}`;
        o += `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${x}" y1="${y}" x2="${gx2}" y2="${gy2}"><stop offset="0" stop-color="${col}" stop-opacity="${c.storm ? 0.5 : 0.32}"/><stop offset=".55" stop-color="${col}" stop-opacity="${c.storm ? 0.2 : 0.12}"/><stop offset="1" stop-color="${col}" stop-opacity="0.02"/></linearGradient>`;
        o += `<linearGradient id="${gid}s" gradientUnits="userSpaceOnUse" x1="${x}" y1="${y}" x2="${gx2}" y2="${gy2}"><stop offset="0" stop-color="${col}" stop-opacity=".9"/><stop offset="1" stop-color="${col}" stop-opacity=".1"/></linearGradient>`;
        o += `<path d="${d}" fill="url(#${gid})" stroke="url(#${gid}s)" stroke-width="1.4" stroke-linejoin="round" ${m.estimated ? 'stroke-dasharray="3 3"' : ''}/>`;
        // Zeitbögen bei +15/30/45/60 min (Bögen um die Zelle statt gerader Striche)
        for (const min of [15, 30, 45, 60]) {
          const A = at(min, -1), B = at(min, 1), rr = Math.hypot(...ctr(min).map((v, k) => v - [x, y][k]));
          o += `<path d="M${pt(A)} A${rr} ${rr} 0 0 1 ${pt(B)}" fill="none" stroke="#fff" stroke-opacity="${c.storm ? 0.55 - min / 300 : 0.25}" stroke-width="1" stroke-dasharray="${min % 30 ? '2 3' : ''}"/>`;
          // Uhrzeit-Plaketten entfallen: Ankunftszeit steht unter dem Radar
        }
        // Chevrons (Variante B): drei verblassende Winkel in Zugrichtung
        const [qx, qy] = P(c.e + ux, c.n + uy), sx = (qx - x) / Math.hypot(qx - x, qy - y), sy = (qy - y) / Math.hypot(qx - x, qy - y), nx = -sy, ny = sx;
        const sz = c.storm ? 1.25 : 0.95;
        const off = Math.max(14, (r0 * 1.6 * 60) / m.speedKmh); // erst außerhalb des Zellkerns
        [0, 9, 18].forEach((dm, i) => {
          const [cx2, cy2] = ctr(off + dm);
          const q = (f, g) => [cx2 + sx * f * sz + nx * g * sz, cy2 + sy * f * sz + ny * g * sz];
          const poly = [q(4, 0), q(-2.5, 6.5), q(-6, 6.5), q(0.5, 0), q(-6, -6.5), q(-2.5, -6.5)].map(pt).join(' L');
          o += `<path d="M${poly} Z" fill="#fff" fill-opacity="${(0.95 - i * 0.27).toFixed(2)}" stroke="#000" stroke-opacity=".55" stroke-width="1.2" stroke-linejoin="round"/>`;
        });
      }
    }
    const rl = c.rotation?.level || 0;
    o += `<g class="blip" data-b="${c.bearing}"><circle cx="${x}" cy="${y}" r="13" fill="${col}" fill-opacity="0" class="halo"/>`;
    o += `<circle cx="${x}" cy="${y}" r="${c.storm ? 7 : 5.5}" fill="${col}" fill-opacity=".35" stroke="${col}" stroke-width="2"/>`;
    if (rl >= 1) {
      const rr = 15, rc = ROTCOL[rl], spin = c.rotation.sense === 'antizyklonal' ? 360 : -360;
      o += `<g><circle cx="${x}" cy="${y}" r="${rr}" fill="none" stroke="${rc}" stroke-width="2.2" stroke-dasharray="${(rr * 2 * Math.PI) / 8 * 0.6} ${(rr * 2 * Math.PI) / 8 * 0.4}" stroke-linecap="round"/><animateTransform attributeName="transform" type="rotate" from="0 ${x} ${y}" to="${spin} ${x} ${y}" dur="${[0, 4, 2.5, 1.4][rl]}s" repeatCount="indefinite"/></g>`;
    }
    o += '</g>';
  }
  o += '</g>';
  // Zuhause
  o += `<circle cx="${cx}" cy="${cy}" r="4.5" fill="#fff" stroke="#2f7bff" stroke-width="2.5"/>`;
  svg.innerHTML = o;
  blips = [...svg.querySelectorAll('.blip')].map((g) => ({ b: +g.dataset.b, halo: g.querySelector('.halo') }));
  drawHud();
}

function sweepLoop(t) {
  const a = ((t % SWEEP_MS) / SWEEP_MS) * 360;
  if ($('lyr-sweep').checked) {
    $('sweep').style.transform = `rotate(${a}deg)`;
    for (const bl of blips) { const dd = (a - bl.b + 360) % 360; bl.halo.setAttribute('fill-opacity', dd < 70 ? ((1 - dd / 70) * 0.55).toFixed(2) : '0'); }
  }
  requestAnimationFrame(sweepLoop);
}

function drawHud() {
  const s = state.status, L0 = s.lightning, st = s.station, d = L0.nearest10Km ?? L0.nearestKm;
  if (WIDGET) {
    const e2 = s.eta && s.eta.minutes <= 180 ? s.eta : null;
    const dw = (s.alerts || [])[0];
    const narrow = innerWidth < 300;
    $('wline').innerHTML = `<div class="w1"><span class="sb-lv mono" style="background:${s.color}">${s.level}</span> <b>${esc(narrow ? s.levelName : s.summary?.title || s.levelName)}</b>${e2 ? ` · <b class="eta">${narrow ? `${e2.minutes}′` : `in ${etaRange(e2)} min`}</b>` : L0.active ? ` · ⚡ ${d} km` : ''}</div>` +
      (dw ? `<div class="w2">${dw.pre ? 'DWD-Vorabinfo' : 'DWD'}: ${esc(eventName(dw))} · ${esc(timingText(dw, Date.now(), 'Europe/Berlin').replace(/ \(.*\)$/, ''))}</div>` : '');
  }
  const f = state.grid?.frames[frameIdx], fc = f && f.t > s.updated + 2.5 * MIN;
  $('hud-tl').innerHTML = `RADAR ${f ? hm(f.t) : '–'}<br>${f ? (fc ? `<span class="fc">Prognose +${Math.round((f.t - s.updated) / MIN)}&nbsp;min</span>` : 'Messung') : 'kein Radar'}`;
  $('hud-bl').innerHTML = `Station<br>${L0.active ? `<span class="${d <= 10 ? 'hot' : 'warm'}">⚡ ${d} km · ${fx(L0.ratePerMin)}/min</span>` : '⚡ keine'}<br>Böe ${fi(st.gustKmh)} km/h ${st.windDirName || ''}`;
  const sc = state.radarView?.cells?.find((c) => c.storm), m = sc?.motion, eta = s.eta && s.eta.minutes <= 180 ? s.eta : null;
  $('hud-br').innerHTML = sc ? `${sc.lightning ? '⚡ ' : ''}Zelle ${sc.distKm} km ${compassDe(sc.bearing)}<br>${m ? `→ ${compassDe(m.dirToDeg)} ${m.speedKmh} km/h${m.estimated ? ' ~' : ''}` : 'Zug unbekannt'}${sc.rotation?.level ? ` · <span class="warn">Rotation</span>` : ''}${eta ? `<br><span class="big">in ${etaRange(eta)}&nbsp;min</span> · ${hm(Date.now() + eta.minutes * MIN)}` : ''}` : 'keine Zelle ≥ 20 mm/h';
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
  if (!overlay) overlay = L.imageOverlay(url, [sw, ne], { opacity: 0.9 }).addTo(map);
  else { overlay.setUrl(url); overlay.setBounds(L.latLngBounds(sw, ne)); }
  const fc = f.t > s.updated + 2.5 * MIN, lbl = $('frame-label');
  lbl.textContent = `${hm(f.t)} ${fc ? `+${Math.round((f.t - s.updated) / MIN)} min` : 'Messung'}`;
  lbl.classList.toggle('fc', fc);
  drawHud();
}

function renderPhaseLegend(s) {
  const on = phaseRelevant(state.phase) && !!state.grid, el = $('phase-leg');
  document.documentElement.classList.toggle('has-phase', on);
  if (!el) return; el.hidden = !on; if (!on) return;
  const sw = (sc) => `<i style="background:linear-gradient(90deg,${sc.map(([, c]) => `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})`).join(',')})"></i>`;
  const b = state.phaseBias;
  el.innerHTML = `<span>${sw(RADAR_SCALE.slice(0, 5))}Regen</span><span>${sw(SLEET_SCALE)}Schneeregen</span><span>${sw(SNOW_SCALE)}Schnee</span>` +
    `<span class="dim">${b ? `Station: Feuchtkugel ${fx(b.meas)} °C (Modell ${fx(b.model)})` : 'Schätzung aus Temperatur und Feuchte'}</span>`;
}

function drawRadar() {
  const s = state.status, grid = state.grid; if (!s?.home || state.tab !== 'live') return;
  if (!map) initMap(s.home);
  state.phaseBias = state.phase && !state.phase.demo ? stationBias(state.phase, s.station, s.home, s.updated || Date.now()) : null;
  frameCache.clear(); drawScope();
  if (!grid) return;
  $('slider').max = String(grid.frames.length - 1);
  let last = 0; grid.frames.forEach((f, i) => { if (f.t <= s.updated + 2.5 * MIN) last = i; });
  if (!playing) showFrame(last);
  // Beim Start der App läuft die Radar-Animation automatisch (nicht im Mac-Widget)
  if (!WIDGET && !drawRadar.autoStarted && grid.frames.length > 1) { drawRadar.autoStarted = true; startPlay(); }
  renderPhaseLegend(s);
  $('legend').innerHTML = RADAR_SCALE.map(([t, c]) => `<span><i style="background:rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})"></i>${String(t).replace('.', ',')}</span>`).join('') + '<span style="width:auto;margin-left:4px">mm/h</span>';
}
$('slider').addEventListener('input', (e) => { stopPlay(); showFrame(+e.target.value); });
function stopPlay() { if (playing) { clearTimeout(playing); playing = null; $('btn-play').textContent = '▶'; } }
// Index des letzten gemessenen Bildes („jetzt“); danach folgen Prognosebilder
function nowFrameIdx() {
  const s = state.status, fr = state.grid?.frames || []; let last = 0;
  fr.forEach((f, i) => { if (f.t <= (s?.updated ?? 0) + 2.5 * MIN) last = i; });
  return last;
}
function startPlay() {
  if (playing) return;
  $('btn-play').textContent = '❚❚';
  const step = () => {
    const n = state.grid?.frames.length || 1;
    showFrame((frameIdx + 1) % n);
    // Am „Jetzt“-Bild und am Ende der Prognose kurz innehalten
    const hold = frameIdx === nowFrameIdx() ? 1500 : frameIdx === n - 1 ? 900 : 400;
    playing = setTimeout(step, hold);
  };
  playing = setTimeout(step, 400);
}
$('btn-play').addEventListener('click', () => (playing ? stopPlay() : startPlay()));

// ============================================================ HÖHENWINDE (geschichtet, Windfahnen + Zahlen)
let wpHour = 0;
function barbSvg(x, y, kn, dirFrom, col, len = 26) {
  const a = (dirFrom * Math.PI) / 180, ux = Math.sin(a), uy = -Math.cos(a), px = -uy, py = ux;
  if (kn < 2.5) return `<circle cx="${x}" cy="${y}" r="4" fill="none" stroke="${col}" stroke-width="1.5"/>`;
  const ex = x + ux * len, ey = y + uy * len;
  let o = `<circle cx="${x}" cy="${y}" r="2" fill="${col}"/><line x1="${x}" y1="${y}" x2="${ex}" y2="${ey}" stroke="${col}" stroke-width="1.8" stroke-linecap="round"/>`;
  let rest = Math.round(kn / 5) * 5, pos = 0;
  while (rest >= 50) { const bx = ex - ux * pos, by = ey - uy * pos; o += `<path d="M${bx} ${by} L${bx + px * 10 - ux * 3} ${by + py * 10 - uy * 3} L${bx - ux * 6} ${by - uy * 6} Z" fill="${col}"/>`; pos += 7.5; rest -= 50; }
  while (rest >= 10) { const bx = ex - ux * pos, by = ey - uy * pos; o += `<line x1="${bx}" y1="${by}" x2="${bx + px * 10 + ux * 3}" y2="${by + py * 10 + uy * 3}" stroke="${col}" stroke-width="1.8" stroke-linecap="round"/>`; pos += 4.5; rest -= 10; }
  if (rest >= 5) { if (pos === 0) pos = 4.5; const bx = ex - ux * pos, by = ey - uy * pos; o += `<line x1="${bx}" y1="${by}" x2="${bx + px * 5.5 + ux * 1.6}" y2="${by + py * 5.5 + uy * 1.6}" stroke="${col}" stroke-width="1.8" stroke-linecap="round"/>`; }
  return o;
}

function renderWindProfile() {
  const e = state.status?.env, profs = e?.profiles || [];
  if (!profs.length) { $('windprof').innerHTML = '<p class="fn">Keine Höhenwind-Daten (Open-Meteo nicht erreichbar).</p>'; $('wp-hours').innerHTML = ''; $('wp-chips').innerHTML = ''; return; }
  const opts = [0, 3, 6, 9].filter((i) => profs[i]);
  if (!opts.includes(wpHour)) wpHour = 0;
  $('wp-hours').innerHTML = opts.map((i) => `<button data-h="${i}" class="${i === wpHour ? 'on' : ''}">${i ? `+${i} h` : 'jetzt'} <span style="color:var(--dim)">${profs[i].time.slice(11, 16)}</span></button>`).join('');
  $('wp-hours').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { wpHour = +b.dataset.h; renderWindProfile(); }));
  const pr = profs[wpHour], k = kinematics(pr.levels);
  renderWindText($('wp-sum'), pr, k, e, true);
  const lv = [...pr.levels].reverse(); // oben zuerst
  const W = 380, rowH = 36, top = 18, H = top + lv.length * rowH + 4, x0 = 64;
  const maxKmh = Math.max(100, Math.ceil(Math.max(...lv.map((l) => l.spd * 3.6)) / 50) * 50);
  const jet = lv.reduce((b, l) => (l.spd > b.spd ? l : b), lv[0]);
  let o = `<svg viewBox="0 0 ${W} ${H}">`;
  // Kopfzeile
  o += `<g font-size="9" fill="#4b5565"><text x="4" y="11">HÖHE</text><text x="${x0 + 30}" y="11" text-anchor="middle">FAHNE</text><text x="${x0 + 66}" y="11">RICHTUNG</text><text x="${x0 + 186}" y="11" text-anchor="end">kn</text><text x="${x0 + 238}" y="11" text-anchor="end">km/h</text><text x="${W - 4}" y="11" text-anchor="end">T °C</text></g>`;
  lv.forEach((l, i) => {
    const y0 = top + i * rowH, yc = y0 + rowH / 2, kmh = l.spd * 3.6, kn = l.spd * 1.944, col = speedColor(kmh);
    // Schichtband mit Geschwindigkeitsbalken (ergibt die Profilform)
    o += `<rect x="${x0}" y="${y0 + 1}" width="${W - x0}" height="${rowH - 2}" fill="${i % 2 ? '#0f141c' : '#121925'}"/>`;
    o += `<rect x="${x0}" y="${y0 + 1}" width="${((W - x0) * Math.min(kmh, maxKmh)) / maxKmh}" height="${rowH - 2}" fill="${col}" fill-opacity=".16"/>`;
    o += `<rect x="${x0}" y="${y0 + 1}" width="3" height="${rowH - 2}" fill="${col}"/>`;
    // Höhe links
    const zTxt = l.z >= 1000 ? `${fx(l.z / 1000)}` : `${fi(l.z)}`, zU = l.z >= 1000 ? 'km' : 'm';
    o += `<text x="${x0 - 22}" y="${yc + 1}" text-anchor="end" font-size="13" font-weight="700" fill="#d3dae4">${l.label === '10 m' ? '10' : zTxt}</text><text x="${x0 - 19}" y="${yc + 1}" font-size="9" fill="#7c8797">${l.label === '10 m' ? 'm' : zU}</text>`;
    o += `<text x="${x0 - 6}" y="${yc + 12}" text-anchor="end" font-size="8.5" fill="#4b5565">${l.label === '10 m' ? 'Boden' : l.label}</text>`;
    // Fahne
    o += barbSvg(x0 + 30, yc + 4, kn, l.dir, col, 22);
    // Zahlen
    o += `<text x="${x0 + 66}" y="${yc + 4}" font-size="13" font-weight="600" fill="#d3dae4">${String(Math.round(l.dir) % 360).padStart(3, '0')}°</text><text x="${x0 + 106}" y="${yc + 4}" font-size="10" fill="#7c8797">${compassDe(l.dir)}</text>`;
    o += `<text x="${x0 + 186}" y="${yc + 5}" text-anchor="end" font-size="16" font-weight="700" fill="${col}">${fi(kn)}</text>`;
    o += `<text x="${x0 + 238}" y="${yc + 4}" text-anchor="end" font-size="11" fill="#9aa6b8">${fi(kmh)}</text>`;
    o += `<text x="${W - 4}" y="${yc + 4}" text-anchor="end" font-size="10" fill="#7c8797">${l.t != null ? fx(l.t, 0) : '–'}</text>`;
    if (l === jet && kmh >= 80) o += `<text x="${x0 + 196}" y="${y0 + 10}" font-size="8" fill="${col}" font-weight="700">JET</text>`;
  });
  // Achse links
  o += `<line x1="${x0 - 0.5}" y1="${top}" x2="${x0 - 0.5}" y2="${H - 4}" stroke="#2a3544"/>`;
  o += '</svg>';
  $('windprof').innerHTML = o;
  const kn = (ms) => (ms == null ? '–' : fi(ms * 1.944));
  $('wp-chips').innerHTML = [
    `<span>Scherung 0–6 km <b>${kn(k.shear06)} kn</b></span>`, `<span>0–1 km <b>${kn(k.shear01)} kn</b></span>`,
    `<span>SRH 0–3 <b>${fi(k.srh03)}</b> m²/s²</span>`,
    k.bunkersRM ? `<span>Zellzug RM <b>→ ${k.bunkersRM.toName} ${k.bunkersRM.speedKmh} km/h</b></span>` : '',
    `<span><b>${esc(k.rating)}</b></span>`,
  ].join('');
  $('wp-src').textContent = `${pr.time.replace('T', ' ')} · Open-Meteo`;
}

// Kurz erklärt, was die Höhenwinde für Gewitter bedeuten
function renderWindText(el, pr, k, e, compact) {
  const w = windSummary(pr.levels, k, e?.capeMax12 ?? null);
  if (!w) { el.innerHTML = ''; return; }
  const col = ['var(--dim)', '#66bb6a', '#e8b33a', '#ef5350'];
  const main = w.points.filter((p) => p.k === 'Scherung' || p.k === 'Drehung').sort((x, y) => y.lvl - x.lvl)[0];
  const zug = w.points.find((p) => p.k === 'Zugrichtung');
  const meaning = (t) => t.split('. ').slice(1).join('. ') || t;
  el.innerHTML = `<p>${esc(w.lead)}</p>` + (compact
    ? `<div class="wt-tags mono">${w.points.map((p) => `<span style="border-color:${col[p.lvl]}"><i>${esc(p.k)}</i> ${esc(p.v)}</span>`).join('')}</div>` +
      `<p class="wt-p">${esc([main ? meaning(main.t) : '', zug ? zug.t.split('. ')[0] + '.' : ''].filter(Boolean).join(' '))}</p>`
    : `<ul>${w.points.map((p) => `<li><b style="color:${col[p.lvl]}">${esc(p.k)}:</b> ${esc(p.t)}</li>`).join('')}</ul>`) +
    (w.note ? `<p class="wt-note">${esc(w.note)}</p>` : '');
}

// ============================================================ REKORDE (kompakt, im Live-Reiter)
async function loadRecords() {
  if (state.demo) state.records = state.records || demoRecords();
  else { try { state.records = await (await api('/api/records')).json(); } catch { /* optional */ } }
  renderRecords();
}
function demoRecords() {
  const now = Date.now(), D = 86400000;
  const v = { gust: [87, 3], rainRate: [96.4, 3], rainDaily: [41.2, 3], stormStrikes: [365, 3], ratePerMin: [21.2, 3], hail: [2.5, 3], nearest: [1, 11], tempDrop: [11.4, 3] };
  return { since: now - 220 * D, values: Object.fromEntries(Object.entries(v).map(([k, [val, d]]) => [k, { v: val, t: now - d * D - 5 * 3600000 }])) };
}
function renderRecords() {
  const rec = state.records || { values: {} };
  $('rec-info').textContent = rec.since ? `seit ${dmy(rec.since)} · neue Rekorde überschreiben die alten` : 'noch keine Daten';
  $('recs').innerHTML = RECORD_TILES.map(([key, label, unit, dec]) => {
    const r = rec.values?.[key], fresh = r && Date.now() - r.t < 86400000;
    return `<div class="${fresh ? 'new' : ''}" title="${fresh ? 'Neuer Rekord (letzte 24 h)' : ''}"><div class="k">${label}</div><div class="v">${r ? fx(r.v, dec) : '–'}${r && unit ? `<small>${unit}</small>` : ''}</div><div class="s">${r ? dmy(r.t) : key === 'hail' ? 'im Archiv eintragen' : '&nbsp;'}</div></div>`;
  }).join('');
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
  const s = state.status; if (!s || state.tab !== 'live' || !$('more').open) return;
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

// Raster in ein Lat/Lon-Bild umprojizieren (berücksichtigt Drehung des RADOLAN-Gitters)
function frameImage(grid, frame, box) {
  const cv = document.createElement('canvas'); const g = cv.getContext('2d');
  // Niederschlagsart je Bildpunkt (nur wenn Lage/Ecken bekannt und es kalt genug ist)
  const ph = phaseRelevant(state.phase) && state.status?.home ? state.phase : null;
  const vals = ph ? phaseAtTime(ph, frame.t) : null, home = state.status?.home, bias = ph ? state.phaseBias : null;
  const colorAt = (val, lat, lon) => {
    const mmh = RATE(val); if (!ph) return rateColor(mmh);
    const k = phaseOf(twCorrected(ph, vals, lat, lon, home, bias));
    return k === 2 ? scaleColor(SNOW_SCALE, mmh) : k === 1 ? scaleColor(SLEET_SCALE, mmh) : rateColor(mmh);
  };
  if (!box) {
    cv.width = grid.w; cv.height = grid.h; const img = g.createImageData(grid.w, grid.h);
    // ohne Eckkoordinaten: Lage aus Heimatpunkt und Pixelgröße (ohne Gitterdrehung)
    const k = grid.kmPerPx || 1, cosL = Math.cos((home?.lat || 50) * Math.PI / 180);
    for (let i = 0; i < frame.data.length; i++) {
      if (!frame.data[i]) continue;
      const x = i % grid.w, y = Math.floor(i / grid.w);
      const col = ph ? colorAt(frame.data[i], home.lat + ((grid.home.y - y) * k) / 111.2, home.lon + ((x - grid.home.x) * k) / (111.2 * cosL)) : rateColor(RATE(frame.data[i]));
      if (col) img.data.set(col, i * 4);
    }
    g.putImageData(img, 0, 0); return cv.toDataURL();
  }
  const W = Math.round(grid.w * 1.15), H = Math.round(grid.h * 1.15); cv.width = W; cv.height = H;
  const img = g.createImageData(W, H); const { tl, tr, bl, br } = grid.corners;
  for (let y = 0; y < grid.h; y++) {
    const v = y / (grid.h - 1);
    for (let x = 0; x < grid.w; x++) {
      const val = frame.data[y * grid.w + x]; if (!val) continue;
      const u = x / (grid.w - 1);
      const lon = (1 - v) * ((1 - u) * tl[0] + u * tr[0]) + v * ((1 - u) * bl[0] + u * br[0]);
      const lat = (1 - v) * ((1 - u) * tl[1] + u * tr[1]) + v * ((1 - u) * bl[1] + u * br[1]);
      const col = colorAt(val, lat, lon); if (!col) continue;
      const px = Math.round(((lon - box.w) / (box.e - box.w)) * (W - 1)), py = Math.round(((box.n - lat) / (box.n - box.s)) * (H - 1));
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (px + ox < W && py + oy < H) img.data.set(col, ((py + oy) * W + px + ox) * 4);
    }
  }
  g.putImageData(img, 0, 0); return cv.toDataURL();
}

// ============================================================ PROFIL
function uvAt(levels, z) {
  const P = levels.map((l) => ({ z: l.z, ...windVector(l.spd, l.dir) }));
  if (z <= P[0].z) return P[0];
  for (let i = 1; i < P.length; i++) if (z <= P[i].z) { const f = (z - P[i - 1].z) / (P[i].z - P[i - 1].z); return { u: P[i - 1].u + f * (P[i].u - P[i - 1].u), v: P[i - 1].v + f * (P[i].v - P[i - 1].v) }; }
  return null;
}

function renderProfile() {
  const e = state.status?.env, pr = e?.profiles?.[0], k = e?.kinematics;
  if (!pr) { $('hodo').innerHTML = '<p class="fn">Keine Profildaten (Open-Meteo nicht erreichbar).</p>'; $('levels').innerHTML = ''; return; }
  $('hodo-time').textContent = `${pr.time.replace('T', ' ')} · Ortszeit`;
  // ---- Wind-Kompass: Pfeile zeigen, wohin der Wind in jeder Höhe weht (Länge = Stärke)
  const S = 160;
  const layers = [[10, 'Boden', '#9aa6b8'], [1000, '1 km', '#ff6b6b'], [3000, '3 km', '#ffb300'], [6000, '6 km', '#66bb6a'], [9000, '9 km', '#42a5f5']];
  const ws = layers.map(([z]) => uvAt(pr.levels, z)).filter(Boolean), mw = k?.meanWind;
  // Ausschnitt so wählen, dass alle Pfeile (und der Ursprung) die Fläche gut nutzen
  const xs = [0, ...ws.map((w) => w.u), mw?.u ?? 0], ys = [0, ...ws.map((w) => w.v), mw?.v ?? 0];
  const cu = (Math.min(...xs) + Math.max(...xs)) / 2, cv = (Math.min(...ys) + Math.max(...ys)) / 2;
  const half = Math.max(8, (Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2) * 1.22 + 2);
  const sc = (S - 16) / half, P = (u, v) => [S + (u - cu) * sc, S - (v - cv) * sc], [ox, oy] = P(0, 0);
  let svg = `<svg viewBox="0 0 ${2 * S} ${2 * S}"><defs><clipPath id="kc"><rect x="0" y="0" width="${2 * S}" height="${2 * S}"/></clipPath>${layers.map(([, , c], i) => `<marker id="ka${i}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker>`).join('')}<marker id="kz" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M0 0L10 5L0 10z" fill="#fff"/></marker></defs><g clip-path="url(#kc)">`;
  const spanKmh = half * 3.6 * 2, step = spanKmh > 260 ? 50 : spanKmh > 120 ? 25 : 10;
  const la = mw ? Math.atan2(mw.v, -mw.u) : Math.PI * 0.75; // Ringbeschriftung gegenüber der Zugrichtung
  for (let r = step; r <= 400; r += step) {
    const rp = (r / 3.6) * sc; if (rp > S * 3) break;
    svg += `<circle cx="${ox.toFixed(1)}" cy="${oy.toFixed(1)}" r="${rp.toFixed(1)}" fill="none" stroke="#1e2734"/>`;
    const tx = ox - Math.cos(la) * rp, ty = oy + Math.sin(la) * rp;
    if (tx > 10 && tx < 2 * S - 30 && ty > 10 && ty < 2 * S - 6) svg += `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" fill="#4b5565" font-size="9" text-anchor="middle">${r} km/h</text>`;
  }
  svg += `<line x1="0" y1="${oy}" x2="${2 * S}" y2="${oy}" stroke="#1e2734" stroke-dasharray="2 4"/><line x1="${ox}" y1="0" x2="${ox}" y2="${2 * S}" stroke="#1e2734" stroke-dasharray="2 4"/></g>`;
  svg += `<g font-size="10" fill="#7c8797" font-weight="700"><path d="M14 26 L19 12 L24 26 Z" fill="#7c8797"/><text x="19" y="38" text-anchor="middle">N</text></g>`;
  // feine Verbindungslinie der Pfeilspitzen (klassischer Hodograph)
  let d = ''; for (let z = 10; z <= 9000; z += 250) { const w = uvAt(pr.levels, z); if (!w) break; const [x, y] = P(w.u, w.v); d += `${d ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; }
  svg += `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="1.2" stroke-dasharray="3 3"/>`;
  layers.forEach(([z, lbl, c], i) => {
    const w = uvAt(pr.levels, z); if (!w) return; const [x, y] = P(w.u, w.v); if (Math.hypot(x - ox, y - oy) < 6) return;
    svg += `<line x1="${ox}" y1="${oy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${c}" stroke-width="3" stroke-linecap="round" marker-end="url(#ka${i})"/>`;
    const ang = Math.atan2(y - oy, x - ox); svg += `<text x="${(x + Math.cos(ang) * 15).toFixed(1)}" y="${(y + Math.sin(ang) * 15 + 3).toFixed(1)}" fill="${c}" font-size="10.5" font-weight="700" text-anchor="middle" paint-order="stroke" stroke="#0b0f15" stroke-width="3">${lbl}</text>`;
  });
  if (mw) {
    const [x, y] = P(mw.u, mw.v), L = Math.hypot(x - ox, y - oy) || 1, nx = -(y - oy) / L, ny = (x - ox) / L;
    const w3 = uvAt(pr.levels, 3000), side = w3 && ((w3.u - mw.u) * (0 - mw.v) - (w3.v - mw.v) * (0 - mw.u)) > 0 ? -1 : 1;
    const lx = ox + (x - ox) * 0.55 + nx * 11 * side, ly = oy + (y - oy) * 0.55 + ny * 11 * side;
    svg += `<line x1="${ox}" y1="${oy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#fff" stroke-width="2.4" stroke-dasharray="6 3" marker-end="url(#kz)"/><text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" fill="#fff" font-size="10" text-anchor="middle" paint-order="stroke" stroke="#0b0f15" stroke-width="3">Gewitterzug</text>`;
  }
  svg += `<circle cx="${ox}" cy="${oy}" r="3.5" fill="#d3dae4"/><text x="${ox}" y="${oy + 14}" fill="#7c8797" font-size="9" text-anchor="middle">du</text>`;
  $('hodo').innerHTML = svg + '</svg>';
  renderWindText($('hodo-txt'), pr, k, e, false);
  $('hodo-txt').insertAdjacentHTML('afterbegin', '<p class="fn">Jeder Pfeil zeigt, <b>wohin</b> der Wind in dieser Höhe weht. Je länger, desto stärker. Zeigen die Pfeile in verschiedene Richtungen oder sind sehr unterschiedlich lang, ändert sich der Wind mit der Höhe (Scherung). Das macht Gewitter langlebiger und kann sie rotieren lassen.</p>');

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
  const fs = forecastStats(ev);
  $('fc-stats').hidden = !fs.n;
  if (fs.n) $('fc-stats').innerHTML = `<b>Prognose-Check</b> · ${fs.timed ? `Ankunftszeit im Schnitt <b>±${fs.mae} min</b> genau${fs.bias ? ` (kam eher ${Math.abs(fs.bias)} min ${fs.bias > 0 ? 'später' : 'früher'})` : ''} · Vorwarnzeit Ø ${fs.leadAvg} min · ` : ''}${fs.hits}/${fs.n} Treffer (±10 min)${fs.missed ? ` · ${fs.missed}× ohne Vorwarnung` : ''}${fs.passed ? ` · ${fs.passed}× vorbeigezogen` : ''}${fs.withRange ? ` · ${fs.inRange}/${fs.withRange}× in der angezeigten Spanne` : ''}${learnText(s?.calib)}`;
  $('events').innerHTML = `<thead><tr><th>Datum</th><th>Start</th><th>Dauer</th><th>St.</th><th>Blitze</th><th>max/min</th><th>nächst. km</th><th>Böe km/h</th><th>Regen mm</th><th>Hagel cm</th><th>Prognose</th></tr></thead><tbody>` +
    (ev.length ? ev.map((e) => `<tr data-id="${esc(e.id)}"><td>${dmy(e.start)}</td><td>${hm(e.start)}</td><td>${e.durationMin}′</td><td><span class="lv" style="background:${LVC[e.peakLevel]}">${e.peakLevel}</span></td><td>${e.strikesTotal}</td><td>${fx(e.maxRatePerMin)}</td><td>${e.nearestKm ?? '–'}</td><td>${fi(e.maxGustKmh)}</td><td>${fx(e.rainSumMm)}</td><td>${e.hailMeasuredCm != null ? `<b>${fx(e.hailMeasuredCm)}</b> gem.` : e.hailMaxCm >= 1 ? `≤${fx(e.hailMaxCm)}` : '–'}</td><td>${fcShort(e.forecastCheck)}</td></tr>`).join('') : '<tr><td colspan="11">Noch keine Gewitter aufgezeichnet.</td></tr>') + '</tbody>';
  $('events').querySelectorAll('tbody tr[data-id]').forEach((tr) => tr.addEventListener('click', () => openEvent(tr.dataset.id)));
}

// Was hat Stormtrace aus deinen Gewittern gelernt?
function learnText(c) {
  const src = Object.entries(c?.sources || {}).filter(([, v]) => v.n >= 3);
  if (!src.length) return `<br><span class="dim">Lernen: ab 3 Gewittern mit Ankunft korrigiert Stormtrace die Ankunftszeit selbst${c?.events ? ` (bisher ${c.events})` : ''}.</span>`;
  const names = { nowcast: 'Radar-Nowcast', track: 'Zellverfolgung', strikes: 'Blitzentfernung' };
  return `<br><b>Gelernt</b> · ${src.map(([k, v]) => `${names[k] || k}: ${v.bias === 0 ? 'kein Versatz' : `${Math.abs(v.bias)} min ${v.bias > 0 ? 'später' : 'früher'}`} (±${v.mae}, ${v.n} Gewitter)`).join(' · ')}`;
}
// Kurzform für die Tabelle: „✓ +4′“, „+18′“, „vorbei“, „ohne“
function fcShort(c) {
  if (!c) return '–';
  if (c.errMin != null) return `<span class="${c.result === 'Treffer' ? 'ok' : 'off'}">${c.result === 'Treffer' ? '✓ ' : ''}${c.errMin > 0 ? '+' : c.errMin < 0 ? '−' : '±'}${Math.abs(c.errMin)}′</span>`;
  return c.result === 'vorbeigezogen' ? 'vorbei' : 'ohne';
}
function fcLong(c) {
  if (!c) return '';
  if (c.errMin != null) return `Um ${hm(c.madeAt)} vorhergesagt: Ankunft ${hm(c.predictedAt)} (${c.leadMin} min Vorwarnung, ${esc(c.source)}). Tatsächlich ${hm(c.arrivalAt)} (${esc(c.arrivalBy)}): ${c.errMin === 0 ? 'auf die Minute' : `${Math.abs(c.errMin)} min ${c.errMin > 0 ? 'später' : 'früher'}`}${c.result === 'Treffer' ? ' → <b>✓ Treffer</b>' : ''}.${c.inRange != null ? ` Angezeigte Spanne ${c.lo}–${c.hi} min: ${c.inRange ? 'getroffen' : 'verfehlt'}.` : ''}`;
  if (c.result === 'vorbeigezogen') return `Es wurde eine Ankunft vorhergesagt${c.firstAt ? ` (${hm(c.firstAt)})` : ''}, das Gewitter ist aber an deiner Station vorbeigezogen.`;
  return `Das Gewitter kam um ${hm(c.arrivalAt)} (${esc(c.arrivalBy)}) an, ohne dass vorher eine Ankunftszeit berechnet wurde.`;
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
    ${e.forecastCheck ? `<div class="fcline"><b>Prognose-Check</b> ${fcLong(e.forecastCheck)}</div>` : ''}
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
  try { const r = await (await api('/api/test-notify')).json(); $('s-msg').textContent = r.ok ? `Gesendet an ${r.push} Gerät(e) per Web Push${r.ntfy ? ' und an ntfy' : ''}.` : 'Kein Empfänger eingerichtet – zuerst „Push auf diesem Gerät aktivieren“.'; } catch (e) { $('s-msg').textContent = e.message; }
});
$('s-refresh').addEventListener('click', () => { $('settings').close(); load(true); });

// ============================================================ Web Push
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const deviceName = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Macintosh/.test(navigator.userAgent) ? 'Mac' : /Android/.test(navigator.userAgent) ? 'Android' : 'Browser');
const keyBytes = (b64) => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
async function pushSubscribe() {
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await (await api('/api/push/key')).json();
  const want = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    const have = sub.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
    if (have && (have.length !== want.length || have.some((b, i) => b !== want[i]))) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  const r = await (await api('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON(), name: deviceName() }) })).json();
  return r.devices;
}
async function enablePush(msg) {
  if (cfg.demo) { msg.textContent = 'Im Demo-Modus nicht möglich – zuerst mit dem Server verbinden.'; return; }
  if (!pushSupported()) { msg.textContent = /iPhone|iPad/.test(navigator.userAgent) ? 'Auf iPhone/iPad funktioniert Push nur, wenn Stormtrace über „Teilen → Zum Home-Bildschirm“ installiert und von dort geöffnet wurde (iOS 16.4 oder neuer).' : 'Dieser Browser unterstützt keine Push-Benachrichtigungen.'; return; }
  const perm = await Notification.requestPermission(); // muss direkt im Klick passieren
  if (perm !== 'granted') { msg.textContent = 'Benachrichtigungen wurden nicht erlaubt. Ändern unter Einstellungen → Mitteilungen → Stormtrace.'; return; }
  try { const n = await pushSubscribe(); msg.textContent = `Aktiv ✓ – ${n} Gerät(e) erhalten Warnungen. Mit „Test-Push“ prüfen.`; localStorage.setItem('st.push', '1'); $('push-banner').hidden = true; localStorage.setItem('st.pushCheck', String(Date.now())); }
  catch (e) { msg.textContent = 'Fehler: ' + e.message; }
}
$('s-push').addEventListener('click', () => enablePush($('s-push-msg')));
$('push-fix').addEventListener('click', () => enablePush($('push-banner-txt')));

// Lebenszeichen-Check: Push kann auf dem iPhone still verfallen (iOS-Update, Mitteilungen aus, Abo abgelaufen).
// Beim Öffnen der App (höchstens alle 6 h) wird geprüft und das Abo erneuert; klappt das nicht, erscheint ein Hinweis.
async function checkPush(force = false) {
  if (cfg.demo || WIDGET || TABLET || localStorage.getItem('st.push') !== '1') return;
  const last = +(localStorage.getItem('st.pushCheck') || 0);
  if (!force && Date.now() - last < 6 * 3600e3) return;
  const warn = (t) => { $('push-banner-txt').textContent = t; $('push-banner').hidden = false; };
  if (!pushSupported()) return; // z. B. im Browser statt der installierten App geöffnet
  if (Notification.permission !== 'granted') return warn('⚠ Push-Warnungen sind aus: Mitteilungen für Stormtrace sind nicht erlaubt (iPhone: Einstellungen → Mitteilungen → Stormtrace).');
  try {
    const reg = await navigator.serviceWorker.ready;
    const before = await reg.pushManager.getSubscription();
    const chk = before ? await (await api('/api/push/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: before.endpoint }) })).json() : { registered: false };
    await pushSubscribe(); // erneuert bzw. meldet das Abo neu an
    $('push-banner').hidden = true;
    localStorage.setItem('st.pushCheck', String(Date.now()));
    if (!chk.registered && chk.removedAt) console.info('Push-Abo war abgelaufen und wurde erneuert');
  } catch (e) {
    warn(`⚠ Push-Warnungen kommen evtl. nicht an: ${e.message}`);
  }
}

// ============================================================ TABLET-MODUS
// Querformat-Dashboard: links Stationswerte + Verlaufsgrafiken, rechts Radar + Gewitterdaten.
// Die Bausteine (Kacheln, Radar, Warnung) werden nur umgehängt, damit Handy- und PC-Ansicht unverändert bleiben.
let tvHours = +(QS.get('hours') || 24);
function setupTablet() {
  $('tv').hidden = false;
  $('tv-left').prepend($('now-panel'));
  const R = $('tv-right'), storm = $('tv-storm');
  R.insertBefore($('statusbar'), storm);
  R.insertBefore($('radar-panel'), storm);
  R.append($('dwd'), $('warnbox'));
  $('now-panel').querySelector('.ph').firstChild.textContent = 'Wetterstation ';
  document.querySelectorAll('#tv-range button').forEach((b) => {
    b.classList.toggle('on', +b.dataset.h === tvHours);
    b.addEventListener('click', () => { tvHours = +b.dataset.h; document.querySelectorAll('#tv-range button').forEach((x) => x.classList.toggle('on', x === b)); drawTvCharts(); });
  });
  // Diagramm-Gerüst
  const box = (id, title, cls = '') => `<div class="tvc ${cls}"><div class="tvc-h"><b>${title}</b><span class="tvc-v mono" id="tvv-${id}"></span></div><canvas id="tvc-${id}"></canvas></div>`;
  const by = Object.fromEntries(TV_CHARTS.map((c) => [c.id, c]));
  $('tv-charts').innerHTML = box('temp', by.temp.title, 'span2') + box('press', by.press.title) + box('wind', by.wind.title) + box('gust', by.gust.title) + box('rose', 'Windrichtung') + ['rain', 'sun', 'strike'].map((id) => box(id, by[id].title)).join('');
}

const TV_CHARTS = [
  { id: 'temp', title: 'Temperatur', unit: '°C', dec: 1, minSpan: 4, series: [{ k: 'T', label: 'Temp.', color: '#ef9a6a', area: true }, { k: 'Td', label: 'Taupunkt', color: '#5fd38d' }] },
  { id: 'press', title: 'Luftdruck', unit: 'hPa', dec: 1, minSpan: 4, series: [{ k: 'p', label: '', color: '#b39ddb', area: true }] },
  { id: 'wind', title: 'Wind', unit: 'km/h', dec: 0, min: 0, minSpan: 10, series: [{ k: 'w', label: 'Mittel', color: '#3aa0c8', area: true }] },
  { id: 'gust', title: 'Böen', unit: 'km/h', dec: 0, min: 0, minSpan: 20, thresh: 60, series: [{ k: 'g', label: 'Böe', color: '#56c2e6', area: true }] },
  { id: 'rain', title: 'Niederschlag', unit: 'mm/h', dec: 1, min: 0, minSpan: 2, series: [{ k: 'rr', label: 'Rate', color: '#4f8fe0', kind: 'bars' }], sec: { k: 'rd', label: 'Tag', color: '#9fc0ef', unit: 'mm', dec: 1, min: 0, minSpan: 2 } },
  { id: 'sun', title: 'Sonne & UV', unit: 'W/m²', dec: 0, min: 0, minSpan: 100, series: [{ k: 'sol', label: 'Sonne', color: '#e8b33a', area: true }], sec: { k: 'uv', label: 'UV', color: '#c58cff', dec: 1, min: 0, minSpan: 3 } },
  { id: 'strike', title: 'Blitze', unit: '/10′', dec: 0, min: 0, minSpan: 4, series: [{ k: 'n', label: 'Anzahl', color: '#e8d33a', kind: 'bars' }], sec: { k: 'd', label: 'Entf.', color: '#ff7b7b', unit: 'km', dec: 0, kind: 'dots', min: 0, max: 40, inv: true } },
];

// 10-min-Abschnitte: gespeicherter Verlauf + frisches Ende aus den Rohdaten der letzten 3 h
function tvBins(t0, t1) {
  const bins = (state.hist?.bins || []).filter((b) => b.t >= t0 - BIN);
  const lastEnd = bins.length ? bins[bins.length - 1].t + BIN : t0;
  const raw = state.samples.filter((x) => x.t >= lastEnd);
  if (raw.length) {
    const strikes = strikeEvents(state.samples);
    for (let b = Math.floor(lastEnd / BIN) * BIN; b <= t1; b += BIN) {
      const xs = raw.filter((x) => x.t >= b && x.t < b + BIN);
      if (xs.length) bins.push(binOf(b, xs, strikes));
    }
  }
  return bins;
}

function drawTvCharts() {
  const s = state.status; if (!TABLET || !s) return;
  const t1 = s.updated || Date.now(), t0 = t1 - tvHours * 3600e3;
  const bins = tvBins(t0, t1);
  for (const c of TV_CHARTS) {
    const cv = $(`tvc-${c.id}`); if (!cv) continue;
    const vis = bins.filter((b) => b.t >= t0);
    const last = (k) => { for (let i = vis.length - 1; i >= 0; i--) if (vis[i][k] != null) return vis[i][k]; return null; };
    const v0 = vis.map((b) => b[c.series[0].k]).filter((v) => v != null);
    const parts = c.series.map((x) => `${x.label ? `<i style="color:${x.color}">${x.label}</i> ` : ''}<b>${fx(last(x.k), c.dec)}</b>`);
    if (c.sec) parts.push(`<i style="color:${c.sec.color}">${c.sec.label}</i> <b>${fx(c.id === 'strike' ? (vis.filter((b) => b.d != null).slice(-1)[0]?.d ?? null) : last(c.sec.k), c.sec.dec)}</b>${c.sec.unit ? ' ' + c.sec.unit : ''}`);
    const mm = c.id === 'strike' ? `Σ ${vis.reduce((a, b) => a + (b.n || 0), 0)}` : c.id === 'rain' ? '' : v0.length ? `${fx(Math.min(...v0), c.dec)} … ${fx(Math.max(...v0), c.dec)}` : '';
    $(`tvv-${c.id}`).innerHTML = `${parts.join(' · ')} <span class="u">${c.unit}</span>${mm ? `<span class="mm">${mm}</span>` : ''}`;
    drawTvChart(cv, c, vis, t0, t1);
  }
  drawWindRose(bins.filter((b) => b.t >= t0));
}

// Windrose: Häufigkeit je Richtung (16 Sektoren, woher der Wind kommt), gestapelt nach Mittelwind
const ROSE_CLS = [{ lo: 0, c: '#1f5f7a', l: '<10' }, { lo: 10, c: '#3aa0c8', l: '10–20' }, { lo: 20, c: '#7fd0ea', l: '20–30' }, { lo: 30, c: '#e8b33a', l: '30–50' }, { lo: 50, c: '#ff6b6b', l: '≥50' }];
function drawWindRose(bins) {
  const cv = $('tvc-rose'); if (!cv) return;
  const H = Math.max(70, cv.parentElement.clientHeight - 22);
  const { g, w } = canvasCtx(cv, H);
  const xs = bins.filter((b) => b.dir != null && b.w != null);
  const calm = xs.filter((b) => b.w < 2).length, moving = xs.filter((b) => b.w >= 2);
  const sec = Array.from({ length: 16 }, () => ROSE_CLS.map(() => 0));
  for (const b of moving) {
    const i = Math.round((((b.dir % 360) + 360) % 360) / 22.5) % 16;
    let k = ROSE_CLS.length - 1; while (k > 0 && b.w < ROSE_CLS[k].lo) k--;
    sec[i][k]++;
  }
  const n = xs.length || 1, tot = sec.map((a) => a.reduce((p, q) => p + q, 0)), maxF = Math.max(...tot, 1) / n;
  const legW = 54, cx = (w - legW) / 2, cy = H / 2, R = Math.min(cx, cy) - 13, r0 = R * 0.14;
  g.font = '10px ' + CSS('--mono'); g.lineWidth = 1;
  // Ringe mit Prozent
  const ringStep = [0.05, 0.1, 0.2, 0.25, 0.5].find((st) => maxF / st <= 4) || 0.5;
  for (let f = ringStep; f <= maxF + 1e-9; f += ringStep) {
    const rr = r0 + ((R - r0) * f) / maxF;
    g.strokeStyle = CSS('--line'); g.beginPath(); g.arc(cx, cy, rr, 0, 7); g.stroke();
    g.fillStyle = CSS('--dim'); g.textAlign = 'left'; g.fillText(`${Math.round(f * 100)}%`, cx + rr * 0.71 + 2, cy - rr * 0.71);
  }
  for (let i = 0; i < 16; i += 2) { const a = (i * 22.5 - 90) * Math.PI / 180; g.strokeStyle = CSS('--line'); g.beginPath(); g.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)); g.lineTo(cx + R * Math.cos(a), cy + R * Math.sin(a)); g.stroke(); }
  // aktuelle Richtung: ganzer Sektor bis zum Rand als heller Fächer (statt Pfeil)
  const cur = state.status?.station, cd = cur?.windDir ?? xs[xs.length - 1]?.dir;
  const curI = cd != null ? Math.round((((cd % 360) + 360) % 360) / 22.5) % 16 : -1;
  const half = (22.5 / 2 - 1.5) * Math.PI / 180;
  if (curI >= 0) {
    const a = (curI * 22.5 - 90) * Math.PI / 180;
    g.fillStyle = 'rgba(255,255,255,.16)'; g.beginPath(); g.arc(cx, cy, R, a - half, a + half); g.arc(cx, cy, r0, a + half, a - half, true); g.closePath(); g.fill();
  }
  // Sektoren
  sec.forEach((cls, i) => {
    const a = (i * 22.5 - 90) * Math.PI / 180; let acc = 0;
    cls.forEach((cnt, k) => {
      if (!cnt) return;
      const ra = r0 + ((R - r0) * (acc / n)) / maxF; acc += cnt;
      const rb = r0 + ((R - r0) * (acc / n)) / maxF;
      g.fillStyle = i === curI ? '#ffffff' : ROSE_CLS[k].c; g.globalAlpha = i === curI ? 0.55 + 0.45 * (k + 1) / ROSE_CLS.length : 1;
      g.beginPath(); g.arc(cx, cy, rb, a - half, a + half); g.arc(cx, cy, ra, a + half, a - half, true); g.closePath(); g.fill(); g.globalAlpha = 1;
    });
  });
  // Himmelsrichtungen
  g.fillStyle = CSS('--muted'); g.textAlign = 'center'; g.font = '600 10px ' + CSS('--mono');
  [['N', 0], ['O', 90], ['S', 180], ['W', 270]].forEach(([t, d]) => { const a = (d - 90) * Math.PI / 180; g.fillText(t, cx + (R + 8) * Math.cos(a), cy + (R + 8) * Math.sin(a) + 3.5); });
  // Legende
  g.textAlign = 'left'; g.font = '9.5px ' + CSS('--mono');
  ROSE_CLS.forEach((c, k) => { const y = H - 8 - (ROSE_CLS.length - 1 - k) * 13; g.fillStyle = c.c; g.fillRect(w - legW + 2, y - 7, 8, 8); g.fillStyle = CSS('--muted'); g.fillText(c.l, w - legW + 13, y); });
  g.fillStyle = CSS('--dim'); g.fillText('km/h', w - legW + 2, H - 8 - ROSE_CLS.length * 13);
  // links oben: aktuelle Richtung (weiß) und Anteil Windstille
  if (curI >= 0) { g.fillStyle = '#ffffff'; g.fillRect(4, 3, 8, 8); g.fillStyle = CSS('--text'); g.fillText('jetzt', 15, 10); }
  g.fillStyle = CSS('--dim'); g.fillText('Stille', 4, 24); g.fillStyle = CSS('--muted'); g.fillText(`${Math.round((calm / n) * 100)} %`, 4, 36);
  const dom = tot.indexOf(Math.max(...tot));
  $('tvv-rose').innerHTML = cd != null ? `<i style="color:#fff">jetzt</i> <b>${compassDe(cd)}</b> ${fi(cd)}° · <i>meist</i> <b>${moving.length ? compassDe(dom * 22.5) : '–'}</b>` : '–';
}

function drawTvChart(cv, c, bins, t0, t1) {
  const H = Math.max(70, cv.parentElement.clientHeight - 22);
  const { g, w } = canvasCtx(cv, H);
  const padL = 40, padR = c.sec ? 36 : 8, top = 6, bot = 20, ih = H - top - bot, iw = w - padL - padR;
  const X = (t) => padL + ((t - t0) / (t1 - t0)) * iw;
  const range = (keys, o) => {
    const v = bins.flatMap((b) => keys.map((k) => b[k])).filter((x) => x != null);
    let lo = o.min ?? (v.length ? Math.min(...v) : 0), hi = o.max ?? (v.length ? Math.max(...v) : 1);
    if (o.min == null && o.max == null || o.max == null) {
      const span = o.minSpan || 1;
      if (hi - lo < span) { if (o.min != null) hi = lo + span; else { const m = (hi + lo) / 2; lo = m - span / 2; hi = m + span / 2; } }
      const pad = (hi - lo) * 0.08; if (o.min == null) lo -= pad; hi += pad;
    }
    return { lo, hi };
  };
  const A = range(c.series.map((x) => x.k), c);
  const Y = (v, r = A, inv = false) => (inv ? top + ((v - r.lo) / (r.hi - r.lo)) * ih : top + ih - ((v - r.lo) / (r.hi - r.lo)) * ih);
  g.font = '10px ' + CSS('--mono'); g.lineWidth = 1;
  // Raster + Achsen
  for (let k = 0; k <= 4; k++) {
    const y = Math.round(top + (ih * k) / 4) + 0.5, v = A.hi - ((A.hi - A.lo) * k) / 4;
    g.strokeStyle = CSS('--line'); g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke();
    g.fillStyle = CSS('--muted'); g.textAlign = 'right'; g.fillText(fx(v, c.dec >= 1 && A.hi - A.lo < 20 ? 1 : 0), padL - 4, y + 3.5);
  }
  // Zeitachse: Stundenmarken, Mitternacht hervorgehoben
  // Beschriftungsabstand an die Breite anpassen (mind. ~48 px je Uhrzeit)
  const step = ([1, 2, 3, 6, 12, 24].find((hh) => (hh * 3600e3 / (t1 - t0)) * iw >= 48) || 24) * 3600e3;
  const off = new Date(t0).getTimezoneOffset() * MIN;
  for (let t = Math.ceil((t0 - off) / step) * step + off; t <= t1; t += step) {
    const x = Math.round(X(t)) + 0.5, mid = new Date(t).getHours() === 0;
    g.strokeStyle = mid ? CSS('--line2') : CSS('--line'); g.setLineDash(mid ? [] : [2, 3]); g.beginPath(); g.moveTo(x, top); g.lineTo(x, top + ih); g.stroke(); g.setLineDash([]);
    g.fillStyle = mid ? CSS('--text') : CSS('--muted'); g.textAlign = 'center';
    g.fillText(mid ? new Date(t).toLocaleDateString('de-DE', { weekday: 'short' }) : hm(t), x, H - 4);
  }
  if (c.thresh != null && c.thresh < A.hi) { g.setLineDash([4, 3]); g.strokeStyle = '#ff6b6b90'; g.beginPath(); g.moveTo(padL, Y(c.thresh)); g.lineTo(w - padR, Y(c.thresh)); g.stroke(); g.setLineDash([]); }
  g.save(); g.beginPath(); g.rect(padL, top, iw, ih); g.clip();
  const bw = Math.max(1.5, (iw * BIN) / (t1 - t0) - 1);
  const drawSeries = (x, r, inv) => {
    const pts = bins.filter((b) => b[x.k] != null).map((b) => ({ t: b.t + BIN / 2, v: b[x.k] }));
    if (x.kind === 'bars') { g.fillStyle = x.color; for (const p of pts) if (p.v > 0) g.fillRect(X(p.t) - bw / 2, Y(p.v, r), bw, top + ih - Y(p.v, r)); return; }
    if (x.kind === 'dots') { g.fillStyle = x.color; for (const p of pts) { g.beginPath(); g.arc(X(p.t), Y(p.v, r, inv), 2.6, 0, 7); g.fill(); } return; }
    // Linie mit Lücken (Station offline > 25 min)
    const segs = []; let cur = [];
    for (const p of pts) { if (cur.length && p.t - cur[cur.length - 1].t > 25 * MIN) { segs.push(cur); cur = []; } cur.push(p); }
    if (cur.length) segs.push(cur);
    for (const sg of segs) {
      if (x.area) {
        const grd = g.createLinearGradient(0, top, 0, top + ih); grd.addColorStop(0, x.color + '55'); grd.addColorStop(1, x.color + '05');
        g.fillStyle = grd; g.beginPath(); g.moveTo(X(sg[0].t), top + ih); for (const p of sg) g.lineTo(X(p.t), Y(p.v, r)); g.lineTo(X(sg[sg.length - 1].t), top + ih); g.closePath(); g.fill();
      }
      g.strokeStyle = x.color; g.lineWidth = 1.6; g.beginPath(); sg.forEach((p, i) => (i ? g.lineTo(X(p.t), Y(p.v, r)) : g.moveTo(X(p.t), Y(p.v, r)))); g.stroke();
    }
  };
  let B = null;
  if (c.sec) { B = range([c.sec.k], c.sec); drawSeries(c.sec, B, c.sec.inv); }
  [...c.series].reverse().forEach((x) => drawSeries(x, A));
  g.restore();
  if (B) { // rechte Achse
    g.fillStyle = c.sec.color; g.textAlign = 'left';
    for (let k = 0; k <= 4; k += 2) { const v = c.sec.inv ? B.lo + ((B.hi - B.lo) * k) / 4 : B.hi - ((B.hi - B.lo) * k) / 4; g.fillText(fx(v, c.sec.dec ?? 0), w - padR + 4, top + (ih * k) / 4 + 3.5); }
  }
}

// Gewitterdaten kompakt (rechts unter dem Radar)
function renderTvStorm(s) {
  const L = s.lightning, e = s.env, near = L.nearest10Km ?? L.nearestKm, eta = s.eta && s.eta.minutes <= 180 ? s.eta : null;
  const cell = (k, v, sub, cls = '') => `<div class="${cls}"><span class="k">${k}</span><span class="v">${v}</span><span class="s">${sub || '&nbsp;'}</span></div>`;
  $('tv-storm').innerHTML = [
    L.active ? cell('Blitze', `${fi(near)} km`, `${fx(L.ratePerMin)}/min · ${L.trend}`, near <= 10 ? 'hot' : 'warm') : cell('Gewitter heute', e ? `${e.probability} %` : '–', e ? `Potenzial ${e.potentialLabel}` : ''),
    cell('Ankunft', eta ? `${etaRange(eta)} min` : '–', eta ? `ca. ${hm(eta.at)} · ${eta.confidence}` : L.active ? (L.approach.state || '') : 'kein Gewitter', eta && eta.minutes <= 20 ? 'hot' : ''),
    cell('Böen erwartet', s.gust?.expectedKmh ? `${fi(s.gust.expectedKmh)} km/h` : e?.gustPotentialKmh ? `${fi(e.gustPotentialKmh)} km/h` : '–', s.gust?.expectedKmh ? 'bei Durchzug' : 'Potenzial heute', (s.gust?.expectedKmh ?? 0) >= 75 ? 'hot' : (s.gust?.expectedKmh ?? 0) >= 60 ? 'warm' : ''),
    cell('Hagel', s.hail?.maxCm >= 1 ? `≤ ${fx(s.hail.maxCm)} cm` : e?.hail?.maxCm >= 1 ? `≤ ${fx(e.hail.maxCm)} cm` : 'kein', L.active ? (s.hail?.label || '').replace(/ \(.*/, '') : 'Potenzial heute', (s.hail?.maxCm ?? 0) >= 3 ? 'hot' : (s.hail?.maxCm ?? 0) >= 2 ? 'warm' : ''),
  ].join('');
}

function renderTablet(s) { renderTvStorm(s); drawTvCharts(); }
if (TABLET) setupTablet();

// ============================================================ Start
let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { drawMeteogram(); if (state.tab === 'profil') renderProfile(); if (TABLET) drawTvCharts(); }, 150); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
load();
// Abo still auffrischen (Abos können ablaufen oder der Server-Schlüssel wechselt)
setTimeout(() => checkPush(true), 3000);
setInterval(() => { if (!document.hidden && !cfg.demo) load(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !cfg.demo) { load(); checkPush(); } });
