// Stormtrace – Stormchaser-Parameter und Rotationsabschätzung.
// Wichtig: Echte Rotation (Mesozyklone) erkennt man nur mit Doppler-Radialwind. Der steht über
// die kostenlose Bright-Sky-Schnittstelle nicht zur Verfügung. Die Rotationsanzeige ist deshalb
// eine ABSCHÄTZUNG aus Umgebung (Helizität, Scherung, CAPE) und Zellverhalten
// (Rechtsabweichung von der Höhenströmung, Kernintensität, Blitzsprung).

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const dirOf = (u, v) => ((Math.atan2(u, v) * 180) / Math.PI + 360) % 360;
const angDiff = (a, b) => ((a - b + 540) % 360) - 180; // a relativ zu b, −180…180 (positiv = rechts)

export function rotationEstimate(cell, env, { jump = false } = {}) {
  const k = env?.kinematics;
  if (!cell || !k) return { score: 0, level: 0, label: 'keine Daten', basis: [] };
  const basis = []; let s = 0;
  const srh3 = k.srh03 ?? 0, srh1 = k.srh01 ?? 0, sh6 = k.shear06 ?? 0, cape = env.capeMax12 ?? 0;
  if (srh3 >= 250) { s += 30; basis.push(`SRH 0–3 km ${srh3} m²/s²`); } else if (srh3 >= 150) { s += 22; basis.push(`SRH 0–3 km ${srh3} m²/s²`); } else if (srh3 >= 100) s += 12;
  if (srh1 >= 150) { s += 8; basis.push(`SRH 0–1 km ${srh1}`); }
  if (sh6 >= 20) { s += 20; basis.push(`Scherung 0–6 km ${Math.round(sh6 * 1.944)} kn`); } else if (sh6 >= 15) { s += 14; basis.push(`Scherung 0–6 km ${Math.round(sh6 * 1.944)} kn`); } else if (sh6 >= 10) s += 6;
  if (cell.maxMmH >= 80) { s += 12; basis.push(`Kern ${cell.maxMmH} mm/h`); } else if (cell.maxMmH >= 50) s += 7;
  if (cell.areaKm2 >= 60) s += 4;
  let sense = 'zyklonal';
  const m = cell.motion, mw = k.meanWind;
  if (m && !m.estimated && mw && m.speedKmh >= 10) {
    const dev = angDiff(m.dirToDeg, dirOf(mw.u, mw.v));
    if (dev >= 15) { s += 20; basis.push(`zieht ${Math.round(dev)}° rechts der Höhenströmung (Rechtsläufer)`); }
    else if (dev <= -15) { s += 10; sense = 'antizyklonal'; basis.push(`zieht ${Math.round(-dev)}° links der Höhenströmung (Linksläufer)`); }
  }
  if (jump && cell.lightning) { s += 8; basis.push('Blitzsprung'); }
  if (cape < 300) s = Math.min(s, 15);
  else if (cape < 800) s = Math.min(s, 55);
  s = Math.round(clamp(s, 0, 100));
  const level = s >= 70 ? 3 : s >= 50 ? 2 : s >= 30 ? 1 : 0;
  return { score: s, level, label: ['keine', 'schwach', 'mäßig', 'stark'][level], sense, basis };
}

// Kennwerte im Stil von Stormchaser-Karten (SPC/ESTOFEX-Begriffe). Vereinfachte Formeln:
// Open-Meteo liefert Oberflächen-CAPE und feste Schichten statt "effektiver" Schichten.
export function chaserParams(env, station) {
  if (!env) return null;
  const k = env.kinematics || {};
  const th = env.thermo;
  // SCP mit MU-CAPE, STP mit ML-CAPE/-LCL/-CIN (SPC-Konvention); ohne Profil: Modell-CAPE
  const cape = th?.mu?.cape ?? env.capeMax12 ?? 0, mlCape = th?.ml?.cape ?? env.capeMax12 ?? 0;
  const cin = th?.ml?.cin ?? env.cin ?? 0;
  const sh6 = k.shear06 ?? env.shear06, sh1 = k.shear01;
  const T = station?.tempC, Td = station?.dewC;
  const lcl = th?.ml?.lcl ?? (T != null && Td != null ? Math.max(0, Math.round(125 * (T - Td))) : null);
  // Supercell Composite Parameter (fest 0–3 km SRH, 0–6 km Scherung)
  const shTerm = sh6 == null || sh6 < 10 ? 0 : Math.min(sh6, 20) / 20;
  const scp = k.srh03 != null ? Math.max(0, (cape / 1000) * (k.srh03 / 50) * shTerm) : null;
  // Significant Tornado Parameter (fixed layer)
  const lclTerm = lcl == null ? 1 : lcl < 1000 ? 1 : lcl > 2000 ? 0 : (2000 - lcl) / 1000;
  const sh6T = sh6 == null || sh6 < 12.5 ? 0 : Math.min(sh6, 30) / 20;
  const cinT = cin > -50 ? 1 : cin < -200 ? 0 : (200 + cin) / 150;
  const stp = k.srh01 != null ? Math.max(0, (mlCape / 1500) * lclTerm * (k.srh01 / 150) * sh6T * cinT) : null;
  const r = (x, d = 1) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
  return {
    cape, capeNow: env.cape, li: env.liMin12, cin, lapse: env.lapseRate, lcl, freezing: env.freezingLevel,
    shear06kn: sh6 != null ? Math.round(sh6 * 1.944) : null, shear01kn: sh1 != null ? Math.round(sh1 * 1.944) : null,
    srh01: k.srh01, srh03: k.srh03, scp: r(scp), stp: r(stp), ship: r(env.hail?.ship, 2),
    bunkersRM: k.bunkersRM || null, meanWind: k.meanWind || null, probability: env.probability, organisation: env.organisation,
    mlCape: th?.ml?.cape ?? null, muCape: th?.mu?.cape ?? null, muElevated: !!th?.mu?.elevated, sbCape: th?.sb?.cape ?? null,
    dcape: env.dcape ?? null, wbz: env.wbz ?? null, pwat: env.pwat ?? null, rainPot: env.rainPotential ?? null,
    corfUp: env.corfidi?.upKmh ?? null, corfDown: env.corfidi?.downKmh ?? null, gustDcape: env.gustDcapeKmh ?? null,
    capeLocal: station?.local?.cape ?? null, capeLocalMl: station?.local?.ml?.cape ?? null, liLocal: station?.local?.li ?? null, cinLocal: station?.local?.cin ?? null,
  };
}

// Farbstufe 0–4 je Parameter (grün … violett), Schwellen an gängigen Stormchaser-Faustwerten orientiert
const T = {
  cape: [300, 1000, 2000, 3000], li: [-1, -3, -6, -9], cin: null, lapse: [6, 6.5, 7, 8], lcl: null,
  shear06kn: [20, 30, 40, 55], shear01kn: [10, 15, 20, 30], srh01: [50, 100, 150, 250], srh03: [100, 150, 250, 400],
  scp: [1, 2, 4, 8], stp: [0.5, 1, 2, 4], ship: [0.5, 1, 1.5, 2.5],
  dcape: [400, 700, 1000, 1300], pwat: [20, 25, 32, 40],
};
export function paramClass(key, v) {
  if (v == null) return -1;
  if (key === 'li') return T.li.filter((t) => v <= t).length;
  if (key === 'lcl') return v <= 800 ? 3 : v <= 1200 ? 2 : v <= 1800 ? 1 : 0;
  if (key === 'cin') return v >= -25 ? 2 : v >= -100 ? 1 : 0;
  const t = T[key]; return t ? t.filter((x) => v >= x).length : 0;
}
