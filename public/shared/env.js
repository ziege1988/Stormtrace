// Stormtrace – Gewitter-Umgebungsanalyse aus Open-Meteo (kostenlos, ohne Schlüssel).
// Reine Funktionen: laufen im Cloudflare Worker, im Browser und in den Tests.

export const OPEN_METEO_HOURLY = [
  'cape', 'lifted_index', 'convective_inhibition', 'wind_gusts_10m', 'weather_code',
  'precipitation', 'freezing_level_height',
  'temperature_500hPa', 'temperature_700hPa', 'temperature_850hPa', 'relative_humidity_850hPa',
  'geopotential_height_500hPa', 'geopotential_height_700hPa',
  'wind_speed_500hPa', 'wind_direction_500hPa', 'wind_speed_700hPa', 'wind_direction_700hPa',
  'wind_speed_850hPa', 'wind_direction_850hPa', 'wind_speed_10m', 'wind_direction_10m',
];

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
export function shipIndex({ cape, mr, lr75, t500, shear06, freezingLevel }) {
  if ([cape, mr, lr75, t500, shear06].some((x) => x == null) || cape <= 0 || t500 >= 0) return 0;
  const sh = clamp(shear06, 7, 27);
  const mrC = Math.min(mr, 13.6);
  let ship = (cape * mrC * lr75 * -t500 * sh) / 42_000_000;
  if (cape < 1300) ship *= cape / 1300;
  if (lr75 < 5.8) ship *= lr75 / 5.8;
  if (freezingLevel != null && freezingLevel < 2400) ship *= freezingLevel / 2400;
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

  // Gewitterwahrscheinlichkeit (Heuristik)
  let p = clamp(capeMax12 / 1500, 0, 1) * 0.7;
  if (liMin12 != null) p += clamp(-liMin12 / 8, 0, 1) * 0.3;
  if (cin != null && Math.abs(cin) > 150) p *= 0.6;
  if (thunderHours.length) p = Math.max(p, 0.55 + Math.min(0.3, thunderHours.length * 0.05));
  if (capeMax12 < 50 && !thunderHours.length) p = Math.min(p, 0.05);
  const probability = Math.round(clamp(p, 0, 0.95) * 100);

  let organisation = 'keine';
  if (capeMax12 >= 100) {
    if (shear06 == null || shear06 < 10) organisation = 'Einzelzellen (Pulsgewitter)';
    else if (shear06 < 18 || capeMax12 < 800) organisation = 'Multizellen / Linien';
    else organisation = 'Superzellen möglich';
  }

  // Böenpotenzial: Modellböe oder grobe Abschätzung aus CAPE (w_max = sqrt(2·CAPE))
  const wmax = Math.sqrt(2 * Math.max(0, capeMax12));
  const convGust = capeMax12 > 300 ? Math.round((0.35 * wmax + (stormMotion ? stormMotion.speedKmh / 3.6 / 2 : 0)) * 3.6) : 0;
  const gustPotentialKmh = Math.max(gustMax12 != null ? Math.round(gustMax12 * 3.6) : 0, convGust);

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
    hail,
    organisation,
    probability,
    potential,
    potentialLabel: ['gering', 'mäßig', 'hoch', 'sehr hoch'][potential],
  };
}
