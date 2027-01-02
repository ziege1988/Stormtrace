// Niederschlagsart (Regen / Schneeregen / Schnee) für das Radar.
// RADOLAN liefert nur die Menge, nicht die Art. Deshalb: Feuchtkugeltemperatur (Tw) aus einem
// Open-Meteo-Raster (Temperatur, Taupunkt, Luftdruck in 2 m) und am Standort mit der eigenen
// Station korrigiert. Tw ist der einfachste gute Anzeiger: fallender Schnee kühlt die Luft
// durch Verdunsten, in trockener Luft schneit es deshalb auch bei Plusgraden.
import { wetBulb } from './parcel.js';

const MIN = 60000, H = 3600e3;
export const PHASE_N = 9;          // 9 × 9 Rasterpunkte
export const PHASE_RADIUS_KM = 115; // deckt das 100-km-Radar ab
// Grenzen (Tw in °C): bis 0,5 Schnee, bis 1,5 Schneeregen, darüber Regen
export const TW_SNOW = 0.5, TW_RAIN = 1.5;
// Station korrigiert die Umgebung: volle Wirkung am Haus, nach ~30 km etwa ein Drittel
const BIAS_KM = 30, BIAS_MAX = 4;

export function phaseGrid(lat, lon, n = PHASE_N, radiusKm = PHASE_RADIUS_KM) {
  const dLat = (2 * radiusKm) / 111.2 / (n - 1);
  const dLon = (2 * radiusKm) / (111.2 * Math.cos((lat * Math.PI) / 180)) / (n - 1);
  const lat0 = lat + radiusKm / 111.2, lon0 = lon - (radiusKm / (111.2 * Math.cos((lat * Math.PI) / 180)));
  const pts = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) pts.push([+(lat0 - r * dLat).toFixed(3), +(lon0 + c * dLon).toFixed(3)]);
  return { n, lat0, lon0, dLat, dLon, pts };
}

export function phaseUrl(g) {
  return 'https://api.open-meteo.com/v1/forecast?latitude=' + g.pts.map((p) => p[0]).join(',') +
    '&longitude=' + g.pts.map((p) => p[1]).join(',') +
    '&hourly=temperature_2m,dew_point_2m,surface_pressure&past_hours=2&forecast_hours=4&timeformat=unixtime&timezone=GMT';
}

// Antwort (Liste je Ort) → Tw je Stunde und Rasterpunkt
export function buildPhase(om, g, now = Date.now()) {
  const list = Array.isArray(om) ? om : [om];
  if (list.length !== g.pts.length) return null;
  const times = (list[0]?.hourly?.time || []).map((t) => t * 1000);
  if (!times.length) return null;
  const tw = times.map((_, i) => list.map((o) => {
    const h = o.hourly || {}, t = h.temperature_2m?.[i], td = h.dew_point_2m?.[i], p = h.surface_pressure?.[i];
    return t == null || td == null ? null : Math.round(wetBulb(t, Math.min(t, td), p || 1000) * 10) / 10;
  }));
  return { t: now, n: g.n, lat0: g.lat0, lon0: g.lon0, dLat: g.dLat, dLon: g.dLon, times, tw };
}

// Tw-Werte aller Rasterpunkte zum Zeitpunkt t (linear zwischen den Stunden)
export function phaseAtTime(ph, t) {
  const T = ph.times; let i = 0;
  while (i < T.length - 2 && T[i + 1] <= t) i++;
  const f = T.length < 2 ? 0 : Math.max(0, Math.min(1, (t - T[i]) / (T[i + 1] - T[i])));
  const a = ph.tw[i], b = ph.tw[Math.min(i + 1, T.length - 1)];
  return a.map((v, k) => (v == null ? b[k] : b[k] == null ? v : v + (b[k] - v) * f));
}

// bilinear im Raster
export function twAt(ph, vals, lat, lon) {
  const n = ph.n;
  const r = Math.max(0, Math.min(n - 1.0001, (ph.lat0 - lat) / ph.dLat));
  const c = Math.max(0, Math.min(n - 1.0001, (lon - ph.lon0) / ph.dLon));
  const r0 = Math.floor(r), c0 = Math.floor(c), fr = r - r0, fc = c - c0;
  const v = (rr, cc) => vals[rr * n + cc];
  const q = [[v(r0, c0), (1 - fr) * (1 - fc)], [v(r0, c0 + 1), (1 - fr) * fc], [v(r0 + 1, c0), fr * (1 - fc)], [v(r0 + 1, c0 + 1), fr * fc]].filter(([x]) => x != null);
  const w = q.reduce((s, [, k]) => s + k, 0);
  return w ? q.reduce((s, [x, k]) => s + x * k, 0) / w : null;
}

// Korrektur durch die eigene Station: gemessene minus modellierte Tw am Haus
export function stationBias(ph, station, home, t) {
  if (!ph || !station || station.tempC == null || station.dewC == null) return null;
  const p = station.pAbsHpa ?? 1000;
  const meas = wetBulb(station.tempC, Math.min(station.tempC, station.dewC), p);
  const model = twAt(ph, phaseAtTime(ph, t), home.lat, home.lon);
  if (model == null) return null;
  return { meas: Math.round(meas * 10) / 10, model: Math.round(model * 10) / 10, bias: Math.max(-BIAS_MAX, Math.min(BIAS_MAX, meas - model)) };
}

export function distKm(aLat, aLon, bLat, bLon) {
  const k = Math.PI / 180, x = (bLon - aLon) * Math.cos(((aLat + bLat) / 2) * k) * 111.2, y = (bLat - aLat) * 111.2;
  return Math.hypot(x, y);
}

// Tw an einem Ort, mit abklingender Stationskorrektur
export function twCorrected(ph, vals, lat, lon, home, bias) {
  const tw = twAt(ph, vals, lat, lon); if (tw == null) return null;
  if (!bias) return tw;
  return tw + bias.bias * Math.exp(-distKm(home.lat, home.lon, lat, lon) / BIAS_KM);
}

// 0 = Regen, 1 = Schneeregen, 2 = Schnee
export const phaseOf = (tw) => (tw == null ? 0 : tw <= TW_SNOW ? 2 : tw < TW_RAIN ? 1 : 0);

// Lohnt sich die Einfärbung überhaupt? (irgendwo im Raster nahe/unter der Regengrenze)
export const phaseRelevant = (ph) => !!ph && ph.tw.some((row) => row.some((v) => v != null && v < TW_RAIN + 0.5));

// Farben (mm/h Wasseräquivalent; Radar ist auf Regen geeicht, bei Schnee nur grob)
export const SNOW_SCALE = [
  [0.1, [225, 228, 255, 120]], [0.5, [205, 205, 255, 165]], [1, [180, 170, 250, 200]], [2, [155, 135, 240, 220]], [5, [125, 95, 225, 235]],
];
export const SLEET_SCALE = [
  [0.1, [255, 205, 225, 120]], [0.5, [255, 175, 205, 165]], [1, [245, 135, 185, 200]], [2, [230, 95, 165, 220]], [5, [205, 65, 145, 235]],
];
export function scaleColor(scale, mmh) { let c = null; for (const [t, col] of scale) if (mmh >= t) c = col; return c; }
