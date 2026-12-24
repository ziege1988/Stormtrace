// Stormtrace – Gewitter-Umgebungsanalyse aus Open-Meteo (kostenlos, ohne Schlüssel).
import { buildSounding, thermo, corfidi, rainPotential } from './parcel.js';
// Reine Funktionen: laufen im Cloudflare Worker, im Browser und in den Tests.

export const OPEN_METEO_HOURLY = [
  'cape', 'lifted_index', 'convective_inhibition', 'wind_gusts_10m', 'weather_code',
  'precipitation', 'freezing_level_height',
  'temperature_500hPa', 'temperature_700hPa', 'temperature_850hPa', 'relative_humidity_850hPa',
  'geopotential_height_500hPa', 'geopotential_height_700hPa',
  'wind_speed_500hPa', 'wind_direction_500hPa', 'wind_speed_700hPa', 'wind_direction_700hPa',
  'wind_speed_850hPa', 'wind_direction_850hPa', 'wind_speed_10m', 'wind_direction_10m',
];

// Druckflächen für Höhenwind-Profil / Hodograph
export const PROFILE_LEVELS = [925, 850, 700, 600, 500, 400, 300, 250];
for (const p of PROFILE_LEVELS) for (const v of ['wind_speed', 'wind_direction', 'geopotential_height', 'temperature']) {
  const k = `${v}_${p}hPa`; if (!OPEN_METEO_HOURLY.includes(k)) OPEN_METEO_HOURLY.push(k);
}
OPEN_METEO_HOURLY.push('temperature_2m', 'dew_point_2m', 'surface_pressure', 'total_column_integrated_water_vapour');
// Druckflächen für die Thermodynamik (Temperatur, Feuchte, Höhe), feiner in der Grenzschicht
export const THERMO_LEVELS = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300, 250];
for (const p of THERMO_LEVELS) for (const v of ['temperature', 'relative_humidity', 'geopotential_height']) {
  const k = `${v}_${p}hPa`; if (!OPEN_METEO_HOURLY.includes(k)) OPEN_METEO_HOURLY.push(k);
}

export function openMeteoUrl(lat, lon) {
  const p = new URLSearchParams({
    latitude: String(lat), longitude: String(lon),
    hourly: OPEN_METEO_HOURLY.join(','),
    wind_speed_unit: 'ms', timezone: 'auto', forecast_days: '2',
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Meteorologische Windrichtung (woher) + Geschwindigkeit -> Vektor (u nach Osten, v nach Norden)
export function windVector(speed, fromDeg) {
  const r = (fromDeg * Math.PI) / 180;
  return { u: -speed * Math.sin(r), v: -speed * Math.cos(r) };
}
export function vectorToDir(u, v) {
  // Richtung, in die sich etwas bewegt (wohin), 0 = Nord
  const deg = (Math.atan2(u, v) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function compassDe(deg) {
  if (deg == null) return '–';
  const names = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return names[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
}

// Sättigungsdampfdruck (hPa) nach Magnus
const esat = (tC) => 6.112 * Math.exp((17.67 * tC) / (tC + 243.5));

// Significant Hail Parameter (SPC), vereinfacht. Liefert eine grobe Hagel-Einordnung.
// Quelle der Formel: NOAA SPC "Significant Hail Parameter". Kalibriert für die USA –
// für Mitteleuropa nur als relativer Indikator verwenden.
export function shipIndex({ cape, mr, lr75, t500, shear06, freezingLevel, wbz = null }) {
  if ([cape, mr, lr75, t500, shear06].some((x) => x == null) || cape <= 0 || t500 >= 0) return 0;
  const sh = clamp(shear06, 7, 27);
  const mrC = Math.min(mr, 13.6);
  let ship = (cape * mrC * lr75 * -t500 * sh) / 42_000_000;
  if (cape < 1300) ship *= cape / 1300;
  if (lr75 < 5.8) ship *= lr75 / 5.8;
  if (freezingLevel != null && freezingLevel < 2400) ship *= freezingLevel / 2400;
  // Feuchtkugel-Nullgradgrenze: über ~3,5 km schmilzt Hagel deutlich, unter ~1,5 km meist kleine Körner (wenig Wachstumszone)
  if (wbz != null) { if (wbz > 3500) ship *= clamp(1 - (wbz - 3500) / 1500, 0.3, 1); else if (wbz < 1500) ship *= clamp(wbz / 1500, 0.5, 1); }
  return Math.max(0, ship);
}

export function hailFromShip(ship, thunderHailCode = false) {
  // Grobe Zuordnung SHIP -> erwartbarer Maximaldurchmesser (cm)
  let r;
  if (ship < 0.2) r = { minCm: 0, maxCm: 0, label: 'kein großer Hagel zu erwarten' };
  else if (ship < 0.5) r = { minCm: 0.5, maxCm: 2, label: 'kleinkörniger Hagel möglich (bis ~2 cm)' };
  else if (ship < 1.0) r = { minCm: 1, maxCm: 3, label: 'Hagel 1–3 cm möglich' };
  else if (ship < 2.0) r = { minCm: 2, maxCm: 5, label: 'großer Hagel 2–5 cm möglich' };
  else r = { minCm: 4, maxCm: 8, label: 'sehr großer Hagel > 4 cm möglich' };
  if (thunderHailCode && r.maxCm < 2) r = { minCm: 0.5, maxCm: 2, label: 'Gewitter mit Hagel im Modell (bis ~2 cm)' };
  return { ...r, ship: Math.round(ship * 100) / 100 };
}

function hourIndex(times, utcOffsetSec, now) {
  // Open-Meteo liefert Ortszeit ohne Zone -> in UTC umrechnen
  let best = 0;
  for (let i = 0; i < times.length; i++) {
    const t = Date.parse(times[i] + 'Z') - utcOffsetSec * 1000;
    if (t <= now) best = i; else break;
  }
  return best;
}

export function computeEnv(om, now = Date.now()) {
  if (!om || !om.hourly || !om.hourly.time) return null;
  const h = om.hourly;
  const off = om.utc_offset_seconds || 0;
  const i0 = hourIndex(h.time, off, now);
  const at = (k, i) => num(h[k]?.[i]);
  const range = (n) => Array.from({ length: n }, (_, k) => i0 + k).filter((i) => i < h.time.length);
  const next12 = range(12);
  const restOfDay = range(24).filter((i) => h.time[i].slice(0, 10) === h.time[i0].slice(0, 10));

  const maxOf = (k, idx) => idx.reduce((m, i) => (at(k, i) != null && (m == null || at(k, i) > m) ? at(k, i) : m), null);
  const minOf = (k, idx) => idx.reduce((m, i) => (at(k, i) != null && (m == null || at(k, i) < m) ? at(k, i) : m), null);

  // Stunde mit höchstem CAPE in den nächsten 12 h für Hagel/Organisation
  let iMax = i0;
  for (const i of next12) if ((at('cape', i) ?? -1) > (at('cape', iMax) ?? -1)) iMax = i;

  const vec = (lvl, i) => {
    const s = at(`wind_speed_${lvl}`, i), d = at(`wind_direction_${lvl}`, i);
    return s == null || d == null ? null : windVector(s, d);
  };
  const v10 = vec('10m', iMax), v850 = vec('850hPa', iMax), v700 = vec('700hPa', iMax), v500 = vec('500hPa', iMax);
  const shear06 = v10 && v500 ? Math.hypot(v500.u - v10.u, v500.v - v10.v) : null;

  // Zugbahn der Zellen ≈ mittlerer Wind 850–500 hPa
  let stormMotion = null;
  const lv = [v850, v700, v500].filter(Boolean);
  if (lv.length) {
    const u = lv.reduce((s, x) => s + x.u, 0) / lv.length;
    const v = lv.reduce((s, x) => s + x.v, 0) / lv.length;
    const dirTo = vectorToDir(u, v);
    stormMotion = { dirToDeg: Math.round(dirTo), toName: compassDe(dirTo), fromName: compassDe(dirTo + 180), speedKmh: Math.round(Math.hypot(u, v) * 3.6) };
  }

  const t500 = at('temperature_500hPa', iMax), t700 = at('temperature_700hPa', iMax);
  const z500 = at('geopotential_height_500hPa', iMax), z700 = at('geopotential_height_700hPa', iMax);
  const lr75 = t500 != null && t700 != null && z500 && z700 ? (t700 - t500) / ((z500 - z700) / 1000) : null;
  const t850 = at('temperature_850hPa', iMax), rh850 = at('relative_humidity_850hPa', iMax);
  let mr = null;
  if (t850 != null && rh850 != null) { const e = (rh850 / 100) * esat(t850); mr = (622 * e) / (850 - e); }

  const cape = at('cape', i0);
  const capeMax12 = maxOf('cape', next12) ?? 0;
  const liMin12 = minOf('lifted_index', next12);
  const cin = at('convective_inhibition', iMax);
  const gustMax12 = maxOf('wind_gusts_10m', next12);
  const codes12 = next12.map((i) => at('weather_code', i));
  const thunderHours = next12.filter((i) => [95, 96, 99].includes(at('weather_code', i))).map((i) => h.time[i]);
  const hailCode = codes12.some((c) => c === 96 || c === 99);
  const thunderToday = restOfDay.some((i) => [95, 96, 99].includes(at('weather_code', i)));

  const ship = shipIndex({ cape: at('cape', iMax), mr, lr75, t500, shear06, freezingLevel: at('freezing_level_height', iMax) });
  const hail = hailFromShip(ship, hailCode);

  // ---- Thermodynamik je Stunde (SB/ML/MU-CAPE mit Feuchtekorrektur, DCAPE, Feuchtkugel-Nullgradgrenze)
  const elev = om.elevation ?? 0;
  const thermoLevels = (i) => THERMO_LEVELS.map((p) => ({ p, t: at(`temperature_${p}hPa`, i), rh: at(`relative_humidity_${p}hPa`, i), z: at(`geopotential_height_${p}hPa`, i) != null ? at(`geopotential_height_${p}hPa`, i) - elev : null }));
  const sndAt = (i) => buildSounding({ p: at('surface_pressure', i), t: at('temperature_2m', i), td: at('dew_point_2m', i) }, thermoLevels(i));
  let th = null, iTh = i0;
  for (const i of next12) {
    const T = thermo(sndAt(i));
    if (T && (!th || (T.mu?.cape ?? 0) > (th.mu?.cape ?? 0))) { th = T; iTh = i; }
  }
  const thNow = thermo(sndAt(i0));
  // Corfidi: mittlerer Wind 850–300 hPa und Wind in 850 hPa zur Stunde der höchsten Energie
  const mw = ['850hPa', '700hPa', '500hPa', '300hPa'].map((l) => vec(l, iTh)).filter(Boolean);
  const mean = mw.length >= 3 ? { u: mw.reduce((a, x) => a + x.u, 0) / mw.length, v: mw.reduce((a, x) => a + x.v, 0) / mw.length } : null;
  const corf = corfidi(mean, vec('850hPa', iTh));
  const pwat = maxOf('total_column_integrated_water_vapour', next12);
  const rainPot = rainPotential({ pwat, slowKmh: corf ? Math.min(corf.meanKmh, corf.upKmh) : null, cape: th?.mu?.cape });
  // Hagel: Feuchtkugel-Nullgradgrenze statt Nullgradgrenze (hohe WBZ = Hagel schmilzt auf dem Weg nach unten)
  const wbzM = th?.wbz ?? null;
  const ship2 = shipIndex({ cape: th?.mu?.cape ?? at('cape', iMax), mr, lr75, t500, shear06, freezingLevel: at('freezing_level_height', iMax), wbz: wbzM });
  const hail2 = hailFromShip(ship2, hailCode);
  // Fallböen aus DCAPE: Abwindgeschwindigkeit √(2·DCAPE), am Boden etwa die Hälfte plus halber Zellzug
  const dc = th?.dcape ?? null, capeUse = Math.max(capeMax12, th?.mu?.cape ?? 0);
  const dcGust = dc != null && capeUse > 300 ? Math.round((0.5 * Math.sqrt(2 * dc) + (stormMotion ? stormMotion.speedKmh / 3.6 / 2 : 0)) * 3.6) : 0;

  // Gewitterwahrscheinlichkeit (Heuristik)
  // MU-CAPE berücksichtigt auch abgehobene (nächtliche) Gewitter, die das Bodenpaket nicht sieht
  const capeP = Math.max(capeMax12, Math.min(th?.mu?.cape ?? 0, capeMax12 + 1500));
  let p = clamp(capeP / 1500, 0, 1) * 0.7;
  if (liMin12 != null) p += clamp(-liMin12 / 8, 0, 1) * 0.3;
  if (cin != null && Math.abs(cin) > 150) p *= 0.6;
  if (thunderHours.length) p = Math.max(p, 0.55 + Math.min(0.3, thunderHours.length * 0.05));
  if (capeP < 50 && !thunderHours.length) p = Math.min(p, 0.05);
  const probability = Math.round(clamp(p, 0, 0.95) * 100);

  let organisation = 'keine';
  if (capeP >= 100) {
    if (shear06 == null || shear06 < 10) organisation = 'Einzelzellen (Pulsgewitter)';
    else if (shear06 < 18 || capeP < 800) organisation = 'Multizellen / Linien';
    else organisation = 'Superzellen möglich';
  }

  // Böenpotenzial: Modellböe oder grobe Abschätzung aus CAPE (w_max = sqrt(2·CAPE))
  const wmax = Math.sqrt(2 * Math.max(0, capeMax12));
  const convGust = capeMax12 > 300 ? Math.round((0.35 * wmax + (stormMotion ? stormMotion.speedKmh / 3.6 / 2 : 0)) * 3.6) : 0;
  const gustPotentialKmh = Math.max(gustMax12 != null ? Math.round(gustMax12 * 3.6) : 0, convGust, dcGust);

  const profiles = buildProfiles(om, i0, 12);
  const kin = profiles.length ? kinematics(profiles[0].levels) : null;

  const potential = probability >= 70 ? 3 : probability >= 40 ? 2 : probability >= 15 ? 1 : 0;
  return {
    hourTime: h.time[i0],
    cape: cape != null ? Math.round(cape) : null,
    capeMax12: Math.round(capeMax12),
    liMin12: liMin12 != null ? Math.round(liMin12 * 10) / 10 : null,
    cin: cin != null ? Math.round(cin) : null,
    shear06: shear06 != null ? Math.round(shear06 * 10) / 10 : null,
    lapseRate: lr75 != null ? Math.round(lr75 * 10) / 10 : null,
    freezingLevel: at('freezing_level_height', iMax),
    stormMotion,
    gustModelKmh: gustMax12 != null ? Math.round(gustMax12 * 3.6) : null,
    gustPotentialKmh,
    thunderHours,
    thunderToday,
    hail: th ? hail2 : hail,
    organisation,
    probability,
    potential,
    potentialLabel: ['gering', 'mäßig', 'hoch', 'sehr hoch'][potential],
    elevation: om.elevation ?? null,
    thermo: th ? { ...th, hourTime: h.time[iTh] } : null,
    thermoNow: thNow,
    thermoLevels: thermoLevels(i0),
    pwat: pwat != null ? Math.round(pwat) : null,
    corfidi: corf,
    rainPotential: rainPot,
    wbz: wbzM,
    dcape: dc,
    gustDcapeKmh: dcGust || null,
    profiles,
    kinematics: kin,
  };
}

// ---------- Höhenwind-Profil ----------
// Je Stunde: Bodenwind (10 m) + Druckflächen, Höhe über Grund (m), Wind (m/s, woher °), Temperatur (°C)
export function buildProfiles(om, i0, hours = 12) {
  const h = om.hourly; const elev = om.elevation ?? 0; const out = [];
  for (let i = i0; i < Math.min(h.time.length, i0 + hours); i++) {
    const levels = [];
    const s10 = num(h.wind_speed_10m?.[i]), d10 = num(h.wind_direction_10m?.[i]);
    if (s10 != null && d10 != null) levels.push({ p: null, label: '10 m', z: 10, spd: s10, dir: d10, t: num(h.temperature_2m?.[i]) });
    for (const p of PROFILE_LEVELS) {
      const spd = num(h[`wind_speed_${p}hPa`]?.[i]), dir = num(h[`wind_direction_${p}hPa`]?.[i]), zz = num(h[`geopotential_height_${p}hPa`]?.[i]);
      if (spd == null || dir == null || zz == null) continue;
      const z = zz - elev; if (z <= 10) continue; // Druckfläche unter Gelände
      levels.push({ p, label: `${p} hPa`, z: Math.round(z), spd, dir, t: num(h[`temperature_${p}hPa`]?.[i]) });
    }
    if (levels.length >= 3) out.push({ time: h.time[i], levels });
  }
  return out;
}

function uvAt(levels, zM) {
  const L = levels.map((l) => ({ z: l.z, ...windVector(l.spd, l.dir) }));
  if (zM <= L[0].z) return { u: L[0].u, v: L[0].v };
  for (let k = 1; k < L.length; k++) if (zM <= L[k].z) {
    const f = (zM - L[k - 1].z) / (L[k].z - L[k - 1].z);
    return { u: L[k - 1].u + f * (L[k].u - L[k - 1].u), v: L[k - 1].v + f * (L[k].v - L[k - 1].v) };
  }
  return null; // oberhalb des Profils
}

// Scherung, Bunkers-Zugbahn (Rechtsläufer), Storm-Relative Helicity 0–1 / 0–3 km
export function kinematics(levels) {
  const at = (km) => uvAt(levels, km * 1000);
  const shear = (a, b) => { const x = at(a), y = at(b); return x && y ? Math.hypot(y.u - x.u, y.v - x.v) : null; };
  const pts = []; for (let km = 0; km <= 6.001; km += 0.25) { const w = at(Math.max(0.01, km)); if (w) pts.push({ km, ...w }); }
  let bunkersRM = null, bunkersLM = null, mean = null;
  if (pts.length && pts[pts.length - 1].km >= 5.9) {
    const mu = pts.reduce((s, p) => s + p.u, 0) / pts.length, mv = pts.reduce((s, p) => s + p.v, 0) / pts.length;
    const low = pts.filter((p) => p.km <= 0.5), high = pts.filter((p) => p.km >= 5.5);
    const avg = (a, k) => a.reduce((s, p) => s + p[k], 0) / a.length;
    const su = avg(high, 'u') - avg(low, 'u'), sv = avg(high, 'v') - avg(low, 'v'); const sm = Math.hypot(su, sv) || 1;
    const D = 7.5;
    bunkersRM = { u: mu + (D * sv) / sm, v: mv - (D * su) / sm };
    bunkersLM = { u: mu - (D * sv) / sm, v: mv + (D * su) / sm };
    mean = { u: mu, v: mv };
  }
  const srh = (topKm) => {
    if (!bunkersRM) return null; let s = 0; const c = bunkersRM;
    for (let km = 0; km < topKm - 1e-6; km += 0.25) {
      const a = at(Math.max(0.01, km)), b = at(km + 0.25); if (!a || !b) return null;
      s += (b.u - c.u) * (a.v - c.v) - (a.u - c.u) * (b.v - c.v);
    }
    return Math.round(s);
  };
  const motion = (m) => m && { u: m.u, v: m.v, speedKmh: Math.round(Math.hypot(m.u, m.v) * 3.6), dirToDeg: Math.round(vectorToDir(m.u, m.v)), toName: compassDe(vectorToDir(m.u, m.v)) };
  const r = (x) => (x == null ? null : Math.round(x * 10) / 10);
  const srh3 = srh(3), s06 = shear(0, 6);
  return {
    shear01: r(shear(0, 1)), shear03: r(shear(0, 3)), shear06: r(s06),
    srh01: srh(1), srh03: srh3,
    bunkersRM: motion(bunkersRM), bunkersLM: motion(bunkersLM), meanWind: motion(mean),
    rating: srh3 == null ? '–' : srh3 >= 250 && (s06 ?? 0) >= 18 ? 'Superzellen-/Tornadoumfeld' : srh3 >= 150 && (s06 ?? 0) >= 15 ? 'rotierende Zellen möglich' : (s06 ?? 0) >= 10 ? 'organisierte Gewitter möglich' : 'schwache Scherung',
  };
}
