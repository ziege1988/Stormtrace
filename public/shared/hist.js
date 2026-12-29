// Stormtrace – Langzeitverlauf der Station (48 h in 10-Minuten-Schritten) für Verlaufsgrafiken.
// Der Server hält die Rohdaten nur 3 h; hier werden fertige 10-Minuten-Abschnitte verdichtet und 48 h aufbewahrt.
import { strikeEvents } from './analysis.js';

const MIN = 60000;
export const BIN = 10 * MIN;
export const KEEP = 48 * 60 * MIN;

const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const mx = (a) => (a.length ? Math.max(...a) : null);
const mn = (a) => (a.length ? Math.min(...a) : null);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const vals = (xs, k) => xs.map((x) => x[k]).filter((v) => v != null && Number.isFinite(v));

// Fasst Rohwerte eines Zeitabschnitts zusammen (auch für das frische Ende in der App)
export function binOf(t, xs, strikes) {
  const st = strikes.filter((e) => e.t >= t && e.t < t + BIN);
  const last = xs[xs.length - 1] || {};
  return {
    t,
    T: r1(avg(vals(xs, 'tempC'))), Td: r1(avg(vals(xs, 'dewC'))), H: r1(avg(vals(xs, 'humidity'))), F: r1(avg(vals(xs, 'feelsC'))),
    p: r1(avg(vals(xs, 'pressHpa'))),
    w: r1(avg(vals(xs, 'windKmh'))), g: r1(mx(vals(xs, 'gustKmh'))), dir: last.windDir ?? null,
    rr: r1(mx(vals(xs, 'rainRateMmH'))), rd: last.rainDailyMm ?? null,
    sol: r1(avg(vals(xs, 'solarWm2'))), uv: r1(mx(vals(xs, 'uvi'))), bgt: r1(avg(vals(xs, 'bgtC'))),
    n: st.reduce((s, e) => s + e.n, 0), d: mn(st.map((e) => e.distKm).filter((v) => v != null)),
  };
}

// Neue, abgeschlossene Abschnitte anhängen. Gibt { hist, changed } zurück.
export function updateHist(hist, samples, now) {
  const bins = hist?.bins ? [...hist.bins] : [];
  if (!samples.length) return { hist: { bins }, changed: false };
  const strikes = strikeEvents(samples);
  let b = bins.length ? bins[bins.length - 1].t + BIN : Math.floor(samples[0].t / BIN) * BIN;
  b = Math.max(b, Math.floor(samples[0].t / BIN) * BIN);
  let changed = false;
  for (; b + BIN <= now; b += BIN) {
    const xs = samples.filter((x) => x.t >= b && x.t < b + BIN);
    if (!xs.length) continue; // Lücke (Station offline) bleibt Lücke
    bins.push(binOf(b, xs, strikes)); changed = true;
  }
  const kept = bins.filter((x) => x.t >= now - KEEP);
  return { hist: { bins: kept }, changed: changed || kept.length !== bins.length };
}
