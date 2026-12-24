// Stormtrace – Thermodynamik des Luftpakets (Gewitterenergie, Fallwinde, Hagel-Schmelzhöhe).
// Rechnet in Druckkoordinaten mit virtueller Temperatur (Feuchtekorrektur), wie in den
// gängigen Sounding-Programmen (SHARPpy/MetPy). Eingabe ist ein Profil aus Open-Meteo-Druckflächen,
// am Boden wahlweise mit den Messwerten deiner Station.
//
//   SB = Luftpaket vom Boden              (Bodenwerte; an heißen Tagen oft zu hoch)
//   ML = durchmischte untere 100 hPa      (realistisch am Nachmittag, Basis für STP)
//   MU = labilstes Paket der unteren 300 hPa (erkennt nächtliche, abgehobene Gewitter; Basis für SCP)

const G = 9.81, CP = 1005.7, RD = 287.04, LV = 2.501e6, EPS = 0.622, K = RD / CP;
export const esat = (tC) => 6.112 * Math.exp((17.67 * tC) / (tC + 243.5)); // hPa (Magnus)
const mixr = (e, p) => (EPS * e) / Math.max(1, p - e);                    // kg/kg
const rsat = (tC, p) => mixr(esat(tC), p);
const dewFromRh = (tC, rh) => { const a = Math.log(Math.max(1, rh) / 100) + (17.67 * tC) / (tC + 243.5); return (243.5 * a) / (17.67 - a); };
const dewFromR = (r, p) => { const e = (r * p) / (EPS + r); const a = Math.log(e / 6.112); return (243.5 * a) / (17.67 - a); };
const tv = (tC, r) => (tC + 273.15) * (1 + 0.61 * r);                     // virtuelle Temperatur (K)
const theta = (tC, p) => (tC + 273.15) * (1000 / p) ** K;
// Äquivalentpotenzielle Temperatur (Bolton 1980, vereinfacht)
const thetaE = (tC, tdC, p) => { const r = rsat(tdC, p); return theta(tC, p) * Math.exp((LV * r) / (CP * (lclTemp(tC, tdC) + 273.15))); };
// Temperatur am Hebungskondensationsniveau (Bolton 1980)
const lclTemp = (tC, tdC) => 1 / (1 / (tdC + 273.15 - 56) + Math.log((tC + 273.15) / (tdC + 273.15)) / 800) + 56 - 273.15;
// Feuchtadiabatischer Gradient in Druckkoordinaten (K/hPa)
function moistDTdp(tC, p) {
  const T = tC + 273.15, r = rsat(tC, p);
  return ((RD * T + LV * r) / (CP + (LV * LV * r * EPS) / (RD * T * T))) / p;
}
// Feuchtkugeltemperatur durch Bisektion der Psychrometergleichung
export function wetBulb(tC, tdC, p) {
  const r = rsat(tdC, p); let lo = tdC - 1, hi = tC + 0.01;
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (CP * (tC - m) - LV * (rsat(m, p) - r) > 0) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// Profil aufbauen. levels: [{p, z (m über Grund), t, rh}] (Open-Meteo), surface: {p, t, td, z=0}
export function buildSounding(surface, levels) {
  if (!surface || surface.t == null || surface.td == null || surface.p == null) return null;
  const up = levels.filter((l) => l.p < surface.p - 2 && l.t != null && l.rh != null && l.z > 0)
    .map((l) => ({ p: l.p, z: l.z, t: l.t, td: Math.min(l.t, dewFromRh(l.t, l.rh)) }))
    .sort((a, b) => b.p - a.p);
  if (up.length < 4) return null;
  return [{ p: surface.p, z: 0, t: surface.t, td: Math.min(surface.t, surface.td) }, ...up];
}
// Werte bei Druck p (log-linear)
function envAt(snd, p) {
  for (let i = 1; i < snd.length; i++) if (p >= snd[i].p) {
    const a = snd[i - 1], b = snd[i], f = Math.log(a.p / p) / Math.log(a.p / b.p);
    return { t: a.t + f * (b.t - a.t), td: a.td + f * (b.td - a.td), z: a.z + f * (b.z - a.z) };
  }
  return null;
}

// Hebt ein Paket (p0, t0, td0) durch das Profil. Integration in ln p, Schritt 5 hPa.
export function liftParcel(snd, p0, t0, td0) {
  const top = snd[snd.length - 1].p, r0 = rsat(td0, p0);
  const tL = lclTemp(t0, td0), pL = p0 * ((tL + 273.15) / (t0 + 273.15)) ** (1 / K);
  let cape = 0, cin = 0, lfc = null, el = null, li = null, tp = t0;
  const dp = 5;
  for (let p = p0 - dp; p >= top; p -= dp) {
    const pPrev = p + dp;
    if (p >= pL) tp = (t0 + 273.15) * (p / p0) ** K - 273.15;                       // trocken bis zur Wolkenbasis
    else if (pPrev > pL) tp = tL - moistDTdp(tL, (pL + p) / 2) * (pL - p);           // Wolkenbasis wird überschritten
    else tp -= moistDTdp(tp, p + dp / 2) * dp;                                       // feuchtadiabatisch
    const e = envAt(snd, p); if (!e) break;
    const rp = p >= pL ? r0 : rsat(tp, p), re = rsat(e.td, p);
    const b = tv(tp, rp) - tv(e.t, re);                                                // Auftrieb (K)
    const dE = RD * b * Math.log(pPrev / p);                                           // J/kg
    if (b > 0) { if (lfc == null) lfc = e.z; cape += dE; el = e.z; } else if (lfc == null) cin += dE;
    if (li == null && p <= 500) li = Math.round((tv(e.t, re) - tv(tp, rp)) * 10) / 10;
  }
  const zL = envAt(snd, pL)?.z ?? Math.max(0, 125 * (t0 - td0));
  return { cape: Math.round(cape), cin: Math.round(Math.min(0, cin)), lcl: Math.round(zL), lfc: lfc != null ? Math.round(lfc) : null, el: el != null ? Math.round(el) : null, li, p0: Math.round(p0) };
}

// Mittelwerte der untersten 100 hPa (θ und Mischungsverhältnis) → ML-Paket
function mixedLayer(snd, depth = 100) {
  const ps = snd[0].p, pt = ps - depth; let th = 0, r = 0, n = 0;
  for (let p = ps; p >= pt; p -= 5) { const e = envAt(snd, p) || snd[0]; th += theta(e.t, p); r += rsat(e.td, p); n++; }
  th /= n; r /= n;
  const t = th * (ps / 1000) ** K - 273.15;
  return { p: ps, t, td: Math.min(t, dewFromR(r, ps)) };
}
// Paket mit höchster θe in den untersten 300 hPa → MU-Paket
function mostUnstable(snd, depth = 300) {
  const ps = snd[0].p; let best = null;
  for (let p = ps; p >= ps - depth; p -= 10) {
    const e = p === ps ? snd[0] : envAt(snd, p); if (!e) break;
    const te = thetaE(e.t, e.td, p); if (!best || te > best.te) best = { p, t: e.t, td: e.td, te };
  }
  return best;
}

// Fallwind-Energie (DCAPE): Paket mit minimaler θe zwischen 700 und 500 hPa sinkt
// feuchtadiabatisch (bei Feuchtkugeltemperatur) zum Boden. Großer Wert = kräftige Fallböen.
function dcape(snd) {
  let src = null;
  for (let p = 700; p >= 500; p -= 10) { const e = envAt(snd, p); if (!e) continue; const te = thetaE(e.t, e.td, p); if (!src || te < src.te) src = { p, te, ...e }; }
  if (!src || src.p >= snd[0].p) return null;
  let tp = wetBulb(src.t, src.td, src.p), sum = 0;
  for (let p = src.p + 5; p <= snd[0].p; p += 5) {
    tp += moistDTdp(tp, p - 2.5) * 5;
    const e = envAt(snd, p); if (!e) continue;
    const b = tv(e.t, rsat(e.td, p)) - tv(tp, rsat(tp, p));
    if (b > 0) sum += RD * b * Math.log(p / (p - 5));
  }
  return Math.round(sum);
}

// Höhe der Feuchtkugel-Nullgradgrenze (m über Grund): darunter schmilzt Hagel nennenswert
function wbz(snd) {
  let prev = null;
  for (const l of snd) {
    const w = wetBulb(l.t, l.td, l.p);
    if (prev && prev.w > 0 && w <= 0) return Math.round(prev.z + (prev.w / (prev.w - w)) * (l.z - prev.z));
    prev = { z: l.z, w };
  }
  return snd[0] && wetBulb(snd[0].t, snd[0].td, snd[0].p) <= 0 ? 0 : null;
}

// Alles in einem Rutsch
export function thermo(snd) {
  if (!snd) return null;
  const s = snd[0], ml = mixedLayer(snd), mu = mostUnstable(snd);
  return {
    sb: liftParcel(snd, s.p, s.t, s.td),
    ml: liftParcel(snd, ml.p, ml.t, ml.td),
    mu: mu ? { ...liftParcel(snd, mu.p, mu.t, mu.td), elevated: s.p - mu.p >= 50 } : null,
    dcape: dcape(snd),
    wbz: wbz(snd),
  };
}

// Paket mit den Messwerten deiner Station (Bodenwerte ersetzen das Modell)
// station: {tempC, dewC, pressHpa (Meeresniveau), pAbsHpa?}, levels: Modellprofil mit rh, elevM: Stationshöhe
export function localParcel(station, levels, elevM = 0) {
  if (station?.tempC == null || station?.dewC == null || !levels?.length) return null;
  const p = station.pAbsHpa ?? (station.pressHpa != null ? station.pressHpa * Math.exp(-elevM / 8430) : null);
  if (p == null) return null;
  const T = thermo(buildSounding({ p, t: station.tempC, td: station.dewC }, levels));
  return T ? { ...T.sb, ml: T.ml, mu: T.mu } : null;
}

// Corfidi-Vektoren (m/s): Zug von Gewitterkomplexen. Kleiner Rückwärts-Vektor (upwind) heißt:
// Zellen bilden sich immer wieder über demselben Ort nach → Starkregen/Überflutung.
// mean = mittlerer Wind 850–300 hPa, llj = Wind 850 hPa (u/v)
export function corfidi(mean, llj) {
  if (!mean || !llj) return null;
  const up = { u: mean.u - llj.u, v: mean.v - llj.v }, down = { u: mean.u + up.u, v: mean.v + up.v };
  return { upwind: up, downwind: down, upKmh: Math.round(Math.hypot(up.u, up.v) * 3.6), downKmh: Math.round(Math.hypot(down.u, down.v) * 3.6), meanKmh: Math.round(Math.hypot(mean.u, mean.v) * 3.6) };
}

// Starkregen-Potenzial aus Wasserdampf der Luftsäule (mm), Zuggeschwindigkeit und Energie
export function rainPotential({ pwat, slowKmh, cape }) {
  if (pwat == null) return null;
  let sc = 0;
  sc += pwat >= 40 ? 3 : pwat >= 32 ? 2 : pwat >= 25 ? 1 : 0;
  if (slowKmh != null) sc += slowKmh <= 10 ? 2 : slowKmh <= 20 ? 1 : 0;
  if ((cape ?? 0) < 150) sc = Math.min(sc, 1);
  const lvl = sc >= 4 ? 3 : sc >= 3 ? 2 : sc >= 2 ? 1 : 0;
  return { lvl, label: ['gering', 'erhöht', 'hoch', 'sehr hoch'][lvl], pwat: Math.round(pwat) };
}
