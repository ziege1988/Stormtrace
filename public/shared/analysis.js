import { rotationEstimate, chaserParams } from './storm.js';
import { buildSummary } from './summary.js';
import { phase, isPreInfo, eventName } from './dwd.js';
import { localParcel } from './parcel.js';
// Stormtrace – Kernanalyse: Stationsdaten (Blitzsensor, Wind, Druck, Regen) + Umgebung + Radar + DWD-Warnungen
// -> Warnstufe 0–5, Intensitätsindex 0–100, Ankunftszeit, Hagel-/Böenabschätzung.

import { compassDe } from './env.js';

export const LEVELS = [
  { level: 0, name: 'Keine Gefahr', color: '#2e7d32', emoji: '🟢' },
  { level: 1, name: 'Gewitterlage möglich', color: '#9e9d24', emoji: '🟡' },
  { level: 2, name: 'Gewitter in der Region', color: '#f9a825', emoji: '🟠' },
  { level: 3, name: 'Gewitter in der Nähe', color: '#ef6c00', emoji: '🟠' },
  { level: 4, name: 'Unwettergefahr', color: '#c62828', emoji: '🔴' },
  { level: 5, name: 'Extreme Gefahr', color: '#6a1b9a', emoji: '🟣' },
];

const MIN = 60000;
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// Aus kumulativem Blitzzähler Einzelereignisse ableiten (Zähler kann um Mitternacht zurückgesetzt werden)
export function strikeEvents(samples) {
  const ev = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    if (b.strikeCount == null || a.strikeCount == null) continue;
    let n = b.strikeCount - a.strikeCount;
    if (n < 0) n = b.strikeCount; // Reset
    const newTime = b.strikeTime && b.strikeTime !== a.strikeTime;
    if (n === 0 && newTime) n = 1;
    if (n > 0) ev.push({ t: newTime ? Math.min(b.strikeTime, b.t) : b.t, n, distKm: b.strikeDistKm });
  }
  return ev;
}

const sumN = (ev, from, to) => ev.filter((e) => e.t > from && e.t <= to).reduce((s, e) => s + e.n, 0);

export function linreg(pts) {
  const n = pts.length; if (n < 2) return null;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); syy += (p.y - my) ** 2; }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy) };
}

export function analyzeLightning(samples, now) {
  const ev = strikeEvents(samples);
  const s10 = sumN(ev, now - 10 * MIN, now), sPrev10 = sumN(ev, now - 20 * MIN, now - 10 * MIN);
  const s30 = sumN(ev, now - 30 * MIN, now), s60 = sumN(ev, now - 60 * MIN, now);
  const recent = ev.filter((e) => e.t > now - 30 * MIN && e.distKm != null);
  const last = ev[ev.length - 1] || null;
  const nearest30 = recent.length ? Math.min(...recent.map((e) => e.distKm)) : null;
  const nearest10 = ev.filter((e) => e.t > now - 10 * MIN && e.distKm != null).reduce((m, e) => Math.min(m, e.distKm), Infinity);

  // Annäherung: lineare Regression Entfernung über Zeit (AS3935 liefert Stufen 1…40 km)
  let approach = { state: 'unbekannt', speedKmh: null, etaMin: null, confidence: 'gering' };
  const pts = recent.map((e) => ({ x: (e.t - now) / MIN, y: e.distKm }));
  if (pts.length >= 3 && Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)) >= 6) {
    const lr = linreg(pts);
    if (lr) {
      const speed = -lr.slope * 60; // km/h, positiv = nähert sich
      const distNow = Math.max(0, lr.intercept);
      const state = speed > 4 ? 'nähert sich' : speed < -4 ? 'zieht ab' : 'stationär';
      const conf = lr.r2 > 0.7 && pts.length >= 5 ? 'hoch' : lr.r2 > 0.4 ? 'mittel' : 'gering';
      approach = { state, speedKmh: Math.round(speed), etaMin: speed > 4 ? Math.round((distNow / speed) * 60) : null, confidence: conf, r2: r1(lr.r2) };
    }
  } else if (recent.length) approach.state = 'zu wenig Daten';

  const rate = s10 / 10, prevRate = sPrev10 / 10;
  // "Lightning Jump": sprunghafte Zunahme der Blitzrate = Hinweis auf Verstärkung (Hagel/Sturmböen)
  const jump = s10 >= 6 && s10 >= 2 * Math.max(1, sPrev10) && s10 - sPrev10 >= 5;
  const trend = s10 > sPrev10 * 1.3 + 1 ? 'zunehmend' : s10 < sPrev10 * 0.7 - 1 ? 'abnehmend' : 'gleichbleibend';
  const lastAgoMin = last ? Math.round((now - last.t) / MIN) : null;
  return {
    active: s30 > 0,
    strikes10: s10, strikesPrev10: sPrev10, strikes30: s30, strikes60: s60,
    ratePerMin: r1(rate), trend, jump,
    nearestKm: nearest30, nearest10Km: Number.isFinite(nearest10) ? nearest10 : null,
    lastKm: last?.distKm ?? null, lastStrikeAgoMin: lastAgoMin,
    // 30/30-Regel: Entwarnung 30 min nach dem letzten Blitz
    allClearInMin: last && lastAgoMin < 30 ? 30 - lastAgoMin : 0,
    approach,
    events: ev.filter((e) => e.t > now - 90 * MIN).map((e) => ({ t: e.t, n: e.n, distKm: e.distKm })),
  };
}

// Regenbeginn: Zeitpunkt, seit dem der Regensensor ununterbrochen „regnet“ meldet
function rainStart(samples) {
  let t = null;
  for (const x of samples) { if (x.raining === true) { if (t == null) t = x.t; } else if (x.raining === false) t = null; }
  return t;
}
// Sonneneinbruch: Strahlung fällt binnen ~15 min auf unter die Hälfte (z. B. Gewitterschirm/Amboss schiebt sich vor die Sonne)
function solarDrop(samples, now) {
  const cur = samples[samples.length - 1]; if (cur?.solarWm2 == null) return null;
  const before = samples.filter((x) => x.t >= now - 40 * MIN && x.t <= now - 10 * MIN && x.solarWm2 != null).map((x) => x.solarWm2);
  if (!before.length) return null;
  const ref = Math.max(...before);
  if (ref < 250) return null;
  const drop = 1 - cur.solarWm2 / ref;
  return drop >= 0.5 ? { from: Math.round(ref), to: Math.round(cur.solarWm2), pct: Math.round(drop * 100) } : null;
}
// Schwüle nach Taupunkt (DWD: schwül ab Dampfdruck 18,8 hPa ≈ Taupunkt 16,5 °C)
export function muggy(dew) {
  if (dew == null) return null;
  return dew >= 21 ? { lvl: 3, label: 'drückend schwül' } : dew >= 18 ? { lvl: 2, label: 'sehr schwül' } : dew >= 16.5 ? { lvl: 1, label: 'schwül' } : dew >= 13 ? { lvl: 0, label: 'leicht feucht' } : { lvl: 0, label: 'angenehm' };
}
// Hitzebelastung nach WBGT (Feuchtkugel-Globetemperatur, ISO 7243 / gängige Sportmedizin-Stufen)
export function heatStress(wbgt) {
  if (wbgt == null) return null;
  return wbgt >= 32 ? { lvl: 4, label: 'extrem' } : wbgt >= 28 ? { lvl: 3, label: 'sehr hoch' } : wbgt >= 25 ? { lvl: 2, label: 'hoch' } : wbgt >= 23 ? { lvl: 1, label: 'mäßig' } : { lvl: 0, label: 'gering' };
}

export function analyzeStation(samples, now) {
  const cur = samples[samples.length - 1] || {};
  const win = (m) => samples.filter((s) => s.t >= now - m * MIN);
  const vals = (arr, k) => arr.map((s) => s[k]).filter((v) => v != null);
  const gust10 = vals(win(10), 'gustKmh');
  const p15 = vals(win(15), 'pressHpa');
  const t20 = vals(win(20), 'tempC');
  const pressJump = p15.length >= 2 && cur.pressHpa != null ? cur.pressHpa - Math.min(...p15) : 0;
  const tempDrop = t20.length >= 2 && cur.tempC != null ? Math.max(...t20) - cur.tempC : 0;
  const p3h = samples.filter((s) => s.t >= now - 180 * MIN && s.pressHpa != null)[0];
  return {
    tempC: r1(cur.tempC), humidity: cur.humidity ?? null, dewC: cur.dewC ?? null,
    pressHpa: cur.pressHpa ?? null, pressTrend3h: p3h && cur.pressHpa != null ? r1(cur.pressHpa - p3h.pressHpa) : null,
    windKmh: cur.windKmh ?? null, gustKmh: cur.gustKmh ?? null, windDir: cur.windDir ?? null, windDirName: compassDe(cur.windDir),
    gustMax10: gust10.length ? Math.max(...gust10) : null,
    rainRate: cur.rainRateMmH ?? null, rainEvent: cur.rainEventMm ?? null, rainDaily: cur.rainDailyMm ?? null,
    pressJump: r1(pressJump), tempDrop: r1(tempDrop),
    // Böenfront/Kaltluftausfluss: Drucksprung ("Gewitternase") + Temperatursturz
    outflow: pressJump >= 1.2 && tempDrop >= 3,
    sampleAgeMin: cur.t ? Math.round((now - cur.t) / MIN) : null,
    source: cur.source || null,
    // Blitzsensor: letzter registrierter Blitz (auch außerhalb des 30-min-Fensters) und Zähler heute
    lastStrikeKm: cur.strikeDistKm ?? null, lastStrikeAt: cur.strikeTime ?? null, strikesToday: cur.strikeCount ?? null,
    rain1h: cur.rain1hMm ?? null, raining: cur.raining ?? null, solar: cur.solarWm2 ?? null, uvi: cur.uvi ?? null, battLightning: cur.battLightning ?? null,
    rainStartAt: rainStart(samples), solarDrop: solarDrop(samples, now),
    feelsC: cur.feelsC ?? null, bgtC: cur.bgtC ?? null, wbgtC: cur.wbgtC ?? null, pAbsHpa: cur.pAbsHpa ?? null,
    muggy: muggy(cur.dewC), heat: heatStress(cur.wbgtC),
  };
}

const sevRank = { minor: 1, moderate: 2, severe: 3, extreme: 4 };

export function analyze({ samples = [], env = null, radar = null, alerts = [], now = Date.now() }) {
  const L = analyzeLightning(samples, now);
  const S = analyzeStation(samples, now);
  const reasons = [];
  let level = 0;
  const up = (lv, why) => { if (lv > level) level = lv; if (why) reasons.push(why); };

  // 1) Umgebung / Prognose
  if (env && env.potential >= 2) up(1, `Gewitterpotenzial ${env.potentialLabel} (${env.probability} %)`);

  // 2) Blitze (eigene Station)
  const near = L.nearestKm, near10 = L.nearest10Km;
  if (L.active) up(2, `${L.strikes30} Blitze in 30 min, nächster ${near ?? '?'} km`);
  if (near != null && near <= 15 && L.lastStrikeAgoMin <= 15 && !(near10 != null && near10 <= 8)) up(3, `Blitze ≤ 15 km`);
  if (L.approach.state === 'nähert sich' && L.approach.etaMin != null && L.approach.etaMin <= 45 && near != null && near <= 30) up(3, `Gewitter nähert sich mit ~${L.approach.speedKmh} km/h`);
  if (near10 != null && near10 <= 8) up(4, `Blitze in ${near10} km Entfernung`);
  if (L.jump && near != null && near <= 25) up(4, 'Sprunghafte Zunahme der Blitzrate (Verstärkung)');
  if (near10 != null && near10 <= 3 && L.ratePerMin >= 1) up(5, 'Gewitter direkt über dir mit hoher Blitzrate');

  // 3) Stationsmessungen
  const g = Math.max(S.gustKmh ?? 0, S.gustMax10 ?? 0);
  if (g >= 100) up(5, `Orkanartige Böe ${g} km/h gemessen`);
  else if (g >= 75) up(4, `Schwere Sturmböe ${g} km/h gemessen`);
  else if (g >= 60) up(3, `Sturmböe ${g} km/h gemessen`);
  if ((S.rainRate ?? 0) >= 50) up(4, `Extremer Regen ${S.rainRate} mm/h`);
  else if ((S.rainRate ?? 0) >= 25 && L.active) up(3, `Starkregen ${S.rainRate} mm/h`);
  if (S.outflow && L.active) up(3, `Böenfront: Druck +${S.pressJump} hPa, Temperatur −${S.tempDrop} °C`);
  // Starkregen nach DWD-Schwellen (Menge der letzten Stunde, gemessen)
  const r1 = S.rain1h ?? 0;
  if (r1 >= 35) up(5, `Extrem heftiger Starkregen: ${r1} l/m² in 1 h`);
  else if (r1 >= 25) up(4, `Heftiger Starkregen: ${r1} l/m² in 1 h`);
  else if (r1 >= 15) up(3, `Starkregen: ${r1} l/m² in 1 h`);
  if (S.raining && L.active && near != null && near <= 15) reasons.push('Regen hat eingesetzt');
  // Sonneneinbruch bei Gewitter in der Nähe: Gewitterschirm (Amboss) schiebt sich heran
  if (S.solarDrop && ((L.active && near != null && near <= 40) || (radar?.stormCell && radar.stormCell.distKm <= 40))) up(2, `Sonne bricht ein (−${S.solarDrop.pct} %): Gewitterschirm zieht auf`);
  // Gewitterenergie mit den eigenen Messwerten nachgerechnet
  S.local = S.sampleAgeMin != null && S.sampleAgeMin <= 15 ? localParcel(S, env?.profiles?.[0]?.levels, env?.elevation ?? 0) : null;
  if (S.local && S.local.cape >= 500 && S.local.cape > (env?.cape ?? 0) * 1.5) up(1, `Station misst feuchtwarme Luft: lokal ${S.local.cape} J/kg Gewitterenergie (Modell ${env?.cape ?? '–'})`);

  // 4) Radar
  if (radar?.available) {
    if (radar.etaHeavyMin != null && radar.etaHeavyMin <= 30 && L.active) up(3, `Starker Niederschlagskern in ~${radar.etaHeavyMin} min`);
    if (radar.nowRateAtHome >= 40) up(4, `Radar: ${radar.nowRateAtHome} mm/h über dir`);
  }

  // 5) Hagel
  const hail = buildHail(env, L, S, radar);
  if (hail.maxCm >= 4 && near != null && near <= 10) up(5, `Großer Hagel bis ${hail.maxCm} cm möglich`);
  else if (hail.maxCm >= 2 && near != null && near <= 15) up(4, `Hagel bis ${hail.maxCm} cm möglich`);

  // 6) Böen-Erwartung
  const gust = buildGust(env, L, S);

  // 7) Offizielle DWD-Warnungen
  // Nur bereits gültige Warnungen heben die Stufe; künftige (Vorabinformation / Beginn später) nur als Hinweis.
  const active = (alerts || []).filter((a) => phase(a, now) !== 'expired');
  for (const a of active) {
    const s = sevRank[a.severity] || 0;
    if (phase(a, now) === 'upcoming' || isPreInfo(a)) {
      if (s >= 2 && /GEWITTER|UNWETTER|HAGEL|ORKAN|STURM/i.test(a.event) && Date.parse(a.onset || 0) - now < 12 * 60 * MIN) up(1, `DWD kündigt an: ${eventName(a)}`);
      continue;
    }
    if (s >= 4) up(5, `DWD: ${a.event}`); else if (s === 3) up(4, `DWD: ${a.event}`); else if (s === 2 && /GEWITTER/i.test(a.event)) up(3, `DWD: ${a.event}`);
  }

  // ETA-Fusion: Radar-Nowcast > Radar-Zellverfolgung > Blitzentfernungstrend
  const etas = [];
  if (radar?.etaHeavyMin != null) etas.push({ min: radar.etaHeavyMin, source: 'Radar-Nowcast (Starkregenkern)', confidence: 'mittel' });
  if (radar?.motion?.etaMin != null) etas.push({ min: radar.motion.etaMin, source: 'Radar-Zellverfolgung', confidence: 'mittel' });
  if (L.approach.etaMin != null) etas.push({ min: L.approach.etaMin, source: 'Blitzentfernung (Station)', confidence: L.approach.confidence });
  let eta = null;
  if (etas.length && (L.active || (radar?.stormCell && radar.stormCell.maxMmH >= 30))) {
    const best = etas[0];
    eta = { minutes: best.min, at: now + best.min * MIN, source: best.source, confidence: etas.length > 1 && Math.abs(etas[0].min - etas[1].min) <= 15 ? 'hoch' : best.confidence, all: etas };
  }

  // Intensitätsindex 0–100
  const score = Math.round(Math.min(100,
    Math.min(30, (L.ratePerMin || 0) * 10) +
    (near != null ? Math.max(0, 25 - near * 0.6) : 0) +
    Math.min(15, Math.max(0, g - 30) / 4) +
    Math.min(10, (S.rainRate ?? 0) / 5) +
    Math.min(10, hail.maxCm * 2.5) +
    (env ? Math.min(10, env.capeMax12 / 250) : 0) +
    (L.jump ? 10 : 0)));

  // Rotationsabschätzung je Radarzelle + Stormchaser-Kennwerte
  if (radar?.cells) {
    for (const c of radar.cells) c.rotation = rotationEstimate(c, env, { jump: L.jump });
    const sc = radar.cells.find((c) => c.storm);
    if (radar.stormCell && sc) radar.stormCell.rotation = sc.rotation;
    if (sc?.rotation?.level >= 2 && L.active) reasons.push(`Rotationsverdacht (${sc.rotation.label}) an der Gewitterzelle`);
  }
  const chaser = chaserParams(env, S);

  const meta = LEVELS[level];
  const headline = buildHeadline(level, L, eta, S);
  const result = {
    updated: now, level, levelName: meta.name, color: meta.color, emoji: meta.emoji, score,
    headline, reasons: [...new Set(reasons)],
    lightning: L, station: S, hail, gust, eta, env, radar, chaser,
    alerts: active.map((a) => ({ id: a.id, event: a.event, headline: a.headline, severity: a.severity, urgency: a.urgency, onset: a.onset, expires: a.expires, description: a.description, instruction: a.instruction, phase: phase(a, now), pre: isPreInfo(a) })),
  };
  result.summary = buildSummary(result);
  return result;
}

function buildHail(env, L, S, radar) {
  let { minCm = 0, maxCm = 0, label = 'keine Daten', ship = null } = env?.hail || {};
  const hints = [];
  // Stations-Hinweise auf Hagel: Temperatursturz + Starkregen + nahe Blitze
  if (S.tempDrop >= 5 && (S.rainRate ?? 0) >= 30 && L.nearest10Km != null && L.nearest10Km <= 8) { hints.push('Temperatursturz + Starkregen bei nahen Blitzen'); maxCm = Math.max(maxCm, 2); }
  if (L.jump) { hints.push('Blitzsprung (Zelle verstärkt sich)'); maxCm = Math.max(maxCm, Math.min(maxCm + 1, 5)); }
  if (radar?.stormCell?.maxMmH >= 80) { hints.push(`Radar-Kern ${radar.stormCell.maxMmH} mm/h`); maxCm = Math.max(maxCm, 2); }
  if (hints.length && label === 'kein großer Hagel zu erwarten') label = 'Hagel möglich (Live-Hinweise)';
  const probability = maxCm >= 4 ? 'hoch' : maxCm >= 2 ? 'mittel' : maxCm >= 1 ? 'gering' : 'sehr gering';
  return { minCm, maxCm, label, ship, probability, hints };
}

function buildGust(env, L, S) {
  const measured = Math.max(S.gustKmh ?? 0, S.gustMax10 ?? 0) || null;
  let expected = env?.gustPotentialKmh ?? null;
  const hints = [];
  if (S.outflow) hints.push('Böenfront an der Station erkannt');
  if (L.jump) { hints.push('Blitzsprung'); expected = Math.max(expected ?? 0, 80); }
  if (measured && (expected == null || measured > expected)) expected = measured;
  const label = expected == null ? 'keine Daten' : expected >= 100 ? 'orkanartig' : expected >= 75 ? 'schwerer Sturm' : expected >= 60 ? 'Sturmböen' : expected >= 40 ? 'stürmische Böen' : 'gering';
  return { measuredKmh: measured, expectedKmh: expected, label, hints };
}

function buildHeadline(level, L, eta, S) {
  if (level === 0) return 'Keine Gewitter in Sicht';
  if (!L.active) return level === 1 ? 'Heute sind Gewitter möglich' : LEVELS[level].name;
  const parts = [`Blitze in ${L.nearest10Km ?? L.nearestKm ?? '?'} km`];
  if (L.approach.state === 'nähert sich') parts.push('nähert sich');
  else if (L.approach.state === 'zieht ab') parts.push('zieht ab');
  if (eta && eta.minutes > 0 && eta.minutes <= 120) parts.push(`Ankunft ~${eta.minutes} min`);
  if ((S.gustMax10 ?? 0) >= 60) parts.push(`Böen ${S.gustMax10} km/h`);
  return parts.join(' · ');
}
