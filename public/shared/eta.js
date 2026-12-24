// Stormtrace – Ankunftszeit (ETA): gewichtete Zusammenführung mehrerer Schätzungen mit Unsicherheit
// und einer einfachen, nachvollziehbaren Selbstkalibrierung aus dem eigenen Gewitter-Archiv.
//
// Jede Quelle liefert eine Minutenzahl und eine Unsicherheit σ (min). Kombiniert wird mit Gewichten 1/σ²
// (je sicherer, desto mehr Gewicht). Die Spanne berücksichtigt zusätzlich, wie weit die Quellen auseinanderliegen.
//
// „Lernen“: Nach jedem Gewitter wird für jede Quelle gespeichert, wie weit sie danebenlag (ohne Korrektur).
// Daraus ergibt sich je Quelle ein typischer Versatz (Median) und eine typische Streuung. Ab 3 Gewittern
// fließt das vorsichtig ein (Schrumpfung n/(n+4), Versatz höchstens ±20 min). So kann ein einzelnes
// Ausreißer-Gewitter die Prognose nicht verbiegen, und alles bleibt im Archiv nachvollziehbar.

const MIN = 60000;
export const ETA_SOURCES = {
  nowcast: 'Radar-Nowcast',
  track: 'Radar-Zellverfolgung',
  strikes: 'Blitzentfernung',
};
// Grund-Unsicherheit je Quelle (min) in Abhängigkeit der Vorlaufzeit
const SIGMA = {
  nowcast: (m) => 4 + 0.25 * m,
  track: (m) => 5 + 0.3 * m,
  strikes: (m, conf) => (conf === 'hoch' ? 5 + 0.3 * m : conf === 'mittel' ? 6 + 0.45 * m : 8 + 0.6 * m),
};

const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

// Kalibrierung je Quelle anwenden. calib.sources[key] = { n, bias (min, + = kam später), mae }
export function applyCalib(key, min, sigma, calib) {
  const c = calib?.sources?.[key];
  if (!c || c.n < 3) return { min, sigma, learned: false };
  const k = c.n / (c.n + 4);
  const bias = Math.max(-20, Math.min(20, c.bias));
  const sig = Math.sqrt((1 - k) * sigma ** 2 + k * (1.25 * Math.max(2, c.mae)) ** 2);
  return { min: Math.max(0, min + k * bias), sigma: sig, learned: true, shift: Math.round(k * bias) };
}

// est: [{ key, min, conf? }] → kombinierte ETA oder null
export function combineEta(est, now, calib = null) {
  const items = est.filter((e) => e.min != null && e.min >= 0).map((e) => {
    const sigma0 = SIGMA[e.key](e.min, e.conf);
    const c = applyCalib(e.key, e.min, sigma0, calib);
    return { key: e.key, source: ETA_SOURCES[e.key], raw: e.min, min: c.min, sigma: c.sigma, learned: c.learned, shift: c.shift ?? 0 };
  });
  if (!items.length) return null;
  const W = items.reduce((a, x) => a + 1 / x.sigma ** 2, 0);
  const mean = items.reduce((a, x) => a + x.min / x.sigma ** 2, 0) / W;
  const sdW = Math.sqrt(1 / W);
  const spread = items.length > 1 ? Math.sqrt(items.reduce((a, x) => a + (x.min - mean) ** 2 / x.sigma ** 2, 0) / W) : 0;
  const sd = Math.max(sdW, spread, 2);
  const minutes = Math.max(0, Math.round(mean));
  const lo = Math.max(0, Math.round(mean - sd)), hi = Math.max(lo + 1, Math.round(mean + sd));
  const rel = sd / Math.max(10, mean);
  const confidence = rel <= 0.25 && items.length > 1 ? 'hoch' : rel <= 0.45 ? 'mittel' : 'gering';
  const main = [...items].sort((a, b) => a.sigma - b.sigma)[0];
  return {
    minutes, at: now + minutes * MIN, lo, hi, confidence,
    source: items.length > 1 ? `${items.length} Quellen, v. a. ${main.source}` : main.source,
    learned: items.some((x) => x.learned),
    all: items.map((x) => ({ key: x.key, source: x.source, raw: x.raw, min: Math.round(x.min), sigma: Math.round(x.sigma), learned: x.learned, shift: x.shift })),
  };
}

// Kalibrierung aus archivierten Gewittern (Prognose-Check je Quelle, unkorrigierte Fehler)
export function calibrate(events) {
  const errs = {};
  for (const e of events) for (const [k, v] of Object.entries(e.forecastCheck?.bySrc || {})) (errs[k] ||= []).push(v);
  const sources = {};
  for (const [k, a] of Object.entries(errs)) {
    const last = a.slice(0, 30); // Events kommen neueste zuerst
    const bias = median(last);
    sources[k] = { n: last.length, bias: Math.round(bias), mae: Math.round(last.reduce((s, x) => s + Math.abs(x - bias), 0) / last.length) };
  }
  return { t: Date.now(), events: events.filter((e) => e.forecastCheck?.errMin != null).length, sources };
}

// Robuste Steigung (Theil-Sen): Median aller paarweisen Steigungen; Ausreißer stören kaum.
// Liefert zusätzlich, wie einig sich die Paare über die Richtung sind (0…1).
export function theilSen(pts) {
  const sl = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (pts[j].x !== pts[i].x) sl.push((pts[j].y - pts[i].y) / (pts[j].x - pts[i].x));
  if (!sl.length) return null;
  const slope = median(sl), intercept = median(pts.map((p) => p.y - slope * p.x));
  const agree = sl.filter((s) => Math.sign(s) === Math.sign(slope)).length / sl.length;
  return { slope, intercept, agree };
}
