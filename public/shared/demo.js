// Demo-Szenario: kräftiges Gewitter zieht aus Westsüdwest mit ~40 km/h heran.
// Wird für die Demo-Ansicht der App und für die Tests verwendet.

const MIN = 60000;

export function demoSamples(now = Date.now(), minutes = 70) {
  const out = []; let count = 120;
  for (let m = minutes; m >= 0; m -= 2) {
    const t = now - m * MIN;
    const progress = (minutes - m) / minutes; // 0 … 1
    const dist = Math.max(3, Math.round(42 - progress * 34)); // 42 km -> 8 km
    const rate = Math.round(2 + progress * progress * 26); // Blitze pro 2 min
    const active = m <= 52;
    if (active) count += rate;
    const outflow = m <= 4;
    out.push({
      t, source: 'demo',
      tempC: outflow ? 28.6 - (4 - m) * 1.4 : 29.3 - progress * 0.8,
      humidity: 58 + progress * 10, dewC: 19.5,
      pressHpa: outflow ? 1006.4 + (4 - m) * 0.55 : 1006.9 - progress * 0.6,
      windKmh: outflow ? 32 : 8 + progress * 6, gustKmh: outflow ? 58 + (4 - m) * 6 : 14 + progress * 10, windDir: 245,
      rainRateMmH: m <= 2 ? 6 : 0, rainEventMm: m <= 2 ? 0.4 : 0, rainDailyMm: m <= 2 ? 0.4 : 0,
      strikeCount: count, strikeDistKm: active ? dist : 40, strikeTime: null,
      rain1hMm: m <= 2 ? 0.4 : 0, raining: m <= 2,
      solarWm2: m <= 12 ? 160 : 760, uvi: m <= 12 ? 1.2 : 6.4, feelsC: outflow ? 27 : 31.5, bgtC: m <= 12 ? 27 : 39, wbgtC: m <= 12 ? 23.5 : 27.2,
    });
  }
  return out;
}

export function demoEnv() {
  return {
    hourTime: '', cape: 1850, capeMax12: 2100, liMin12: -6.2, cin: -25, shear06: 19.5, lapseRate: 7.1, freezingLevel: 3800,
    stormMotion: { dirToDeg: 65, toName: 'ONO', fromName: 'WSW', speedKmh: 41 },
    gustModelKmh: 64, gustPotentialKmh: 92, thunderHours: ['16:00', '17:00', '18:00'], thunderToday: true,
    hail: { minCm: 2, maxCm: 5, label: 'großer Hagel 2–5 cm möglich', ship: 1.4 },
    thermo: { sb: { cape: 2650, cin: -10, lcl: 1150 }, ml: { cape: 1850, cin: -25, lcl: 1320 }, mu: { cape: 2650, cin: -10, lcl: 1150, elevated: false }, dcape: 980, wbz: 2850 },
    dcape: 980, wbz: 2850, pwat: 31, gustDcapeKmh: 92,
    corfidi: { upKmh: 14, downKmh: 68, meanKmh: 41 }, rainPotential: { lvl: 1, label: 'erhöht', pwat: 31 },
    organisation: 'Superzellen möglich', probability: 85, potential: 3, potentialLabel: 'sehr hoch', elevation: 373,
  };
}

// Glatte Pseudo-Zufallsstruktur (Value Noise) für realistischere Zellformen
function hash(x, y, seed) { const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453; return n - Math.floor(n); }
function noise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const sm = (t) => t * t * (3 - 2 * t);
  const a = hash(xi, yi, seed), b = hash(xi + 1, yi, seed), c = hash(xi, yi + 1, seed), d = hash(xi + 1, yi + 1, seed);
  return (a + (b - a) * sm(xf)) + ((c + (d - c) * sm(xf)) - (a + (b - a) * sm(xf))) * sm(yf);
}
const fbm = (x, y, seed) => noise(x, y, seed) * 0.55 + noise(x * 2.1, y * 2.1, seed + 3) * 0.3 + noise(x * 4.3, y * 4.3, seed + 7) * 0.15;

// Synthetisches Radarraster (1 km): Gewitterlinie mit Kernen, Amboss-/Stratiformbereich, unregelmäßige Ränder
export function demoRadarGrid(now = Date.now(), radiusKm = 100) {
  const w = 2 * radiusKm + 1, h = w, home = { x: radiusKm, y: radiusKm };
  const frames = [];
  const dir = (65 * Math.PI) / 180, speed = 41 / 60; // km/min, Zug nach ONO
  const ax = Math.sin(dir), ay = -Math.cos(dir);     // Einheitsvektor Zugrichtung (Bildkoordinaten)
  const px = -ay, py = ax;                            // senkrecht dazu
  const cells = [
    { d0: 16, side: 0, amp: 1.0, r: 5.5, seed: 1 },   // Blitzzelle
    { d0: 21, side: 9, amp: 0.65, r: 4.5, seed: 2 },
    { d0: 24, side: -11, amp: 0.55, r: 5, seed: 3 },
    { d0: 47, side: 26, amp: 0.7, r: 6.5, seed: 4 },
    { d0: -32, side: -28, amp: 0.45, r: 7, seed: 5 },
  ];
  for (let m = -60; m <= 120; m += 5) {
    const t = Math.floor(now / (5 * MIN)) * 5 * MIN + m * MIN;
    const dt = (t - now) / MIN;
    const data = new Uint16Array(w * h);
    for (const c of cells) {
      const along = -c.d0 + speed * dt;
      const cx = home.x + along * ax + c.side * px, cy = home.y + along * ay + c.side * py;
      const life = dt > 30 ? Math.max(0.25, 1 - (dt - 30) / 110) : dt < -40 ? 0.6 : 1;
      const R = c.r * 5;
      for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(h, cy + R); y++)
        for (let x = Math.max(0, Math.floor(cx - R)); x < Math.min(w, cx + R); x++) {
          const dx = x - cx, dy = y - cy;
          const a = dx * ax + dy * ay, b = dx * px + dy * py; // entlang / quer zur Zugbahn
          const nz = fbm(x * 0.12 + t / 9e5, y * 0.12, c.seed);
          // Kern vorne, Stratiform-/Ambossregen nach hinten ausgezogen
          const core = Math.exp(-((a * a) / (c.r * c.r) + (b * b) / (c.r * c.r * 0.7)) * 2.2) * 95;
          const tail = a < 0 ? Math.exp(-((a * a) / (c.r * c.r * 9) + (b * b) / (c.r * c.r * 2.2))) * 9 : Math.exp(-((a * a) / (c.r * c.r * 1.5) + (b * b) / (c.r * c.r * 2.2))) * 7;
          let mmh = c.amp * life * (core * (0.55 + nz) + tail * (0.4 + nz * 1.2));
          if (mmh < 0.25) continue;
          const v = Math.round((mmh * 100) / 12);
          if (v > data[y * w + x]) data[y * w + x] = v;
        }
    }
    frames.push({ t, data });
  }
  return { w, h, home, frames, kmPerPx: 1, rotDeg: 0 };
}

// Höhenwind-Profil für die Demo (Rechtsdrehung, typisch für organisierte Gewitter)
export function demoProfiles(buildProfiles, kinematics, now = Date.now()) {
  const n = 12, times = [], H = {};
  const base = new Date(now); base.setMinutes(0, 0, 0);
  for (let i = 0; i < n; i++) times.push(new Date(base.getTime() + i * 3600000).toISOString().slice(0, 16));
  const prof = [['10m', 4, 140, null, 29], ['925hPa', 9, 165, 800, 23], ['850hPa', 13, 195, 1520, 17], ['700hPa', 17, 228, 3120, 5],
    ['600hPa', 20, 242, 4330, -3], ['500hPa', 24, 252, 5800, -13], ['400hPa', 29, 258, 7420, -25], ['300hPa', 34, 262, 9380, -40], ['250hPa', 36, 265, 10600, -49]];
  for (const [lvl, spd, dir, z, T] of prof) {
    H[`wind_speed_${lvl}`] = times.map((_, i) => spd * (1 + 0.04 * Math.sin(i / 2)));
    H[`wind_direction_${lvl}`] = times.map((_, i) => dir + i * 1.5);
    if (z) H[`geopotential_height_${lvl}`] = times.map(() => z);
    H[lvl === '10m' ? 'temperature_2m' : `temperature_${lvl}`] = times.map(() => T);
  }
  const om = { elevation: 373, hourly: { time: times, ...H } };
  const profiles = buildProfiles(om, 0, n);
  return { profiles, kinematics: kinematics(profiles[0].levels) };
}

// 48-h-Verlauf für den Tablet-Modus im Demo (Tagesgang, Druckfall, Gewitter am Ende kommt aus demoSamples)
export function demoHist(now = Date.now()) {
  const BIN = 10 * MIN, end = Math.floor((now - 72 * MIN) / BIN) * BIN, bins = [];
  for (let t = end - 48 * 60 * MIN; t <= end; t += BIN) {
    const d = new Date(t), h = d.getHours() + d.getMinutes() / 60;
    const day = Math.cos(((h - 15) / 24) * 2 * Math.PI);           // 1 um 15 Uhr, −1 um 3 Uhr
    const sun = Math.max(0, Math.sin(((h - 5.5) / 15) * Math.PI)); // 5:30–20:30
    const k = (t - (end - 48 * 60 * MIN)) / (48 * 60 * MIN);
    const T = 21.5 + 7.5 * day + k * 1.5, Td = 16.5 + 1.2 * Math.sin(h / 3) + k * 2.5;
    bins.push({
      t, T: Math.round(T * 10) / 10, Td: Math.round(Td * 10) / 10, H: Math.round(100 * Math.exp((17.6 * Td) / (243 + Td) - (17.6 * T) / (243 + T))), F: Math.round((T + (Td > 16 ? 1.5 : 0)) * 10) / 10,
      p: Math.round((1014.5 - k * 7 + 0.6 * Math.sin((h / 12) * Math.PI)) * 10) / 10,
      w: Math.round((5 + 7 * sun + 2 * Math.sin(t / 7e5)) * 10) / 10, g: Math.round(12 + 16 * sun + 4 * Math.abs(Math.sin(t / 5e5))), dir: Math.round((250 + 45 * Math.sin(t / 9e6) + 25 * Math.sin(t / 1.3e6) + 360) % 360),
      rr: 0, rd: 0, sol: Math.round(820 * sun ** 1.3 * (0.85 + 0.15 * Math.sin(t / 9e5))), uv: Math.round(7.5 * sun ** 1.6 * 10) / 10,
      bgt: Math.round((T + 11 * sun) * 10) / 10, n: 0, d: null,
    });
  }
  return { bins };
}

// Demo für Schnee/Schneeregen (?demo=1&snow=1): Norden kalt, Süden mild
import { phaseGrid } from './phase.js';
export function demoPhase(home, now) {
  const g = phaseGrid(home.lat, home.lon), t0 = Math.floor(now / 3600e3) * 3600e3;
  const times = [-2, -1, 0, 1, 2, 3].map((k) => t0 + k * 3600e3);
  const tw = times.map((_, i) => g.pts.map((_, j) => Math.round((-3 + (Math.floor(j / g.n) / (g.n - 1)) * 7 + 0.1 * i) * 10) / 10));
  return { demo: true, t: now, n: g.n, lat0: g.lat0, lon0: g.lon0, dLat: g.dLat, dLon: g.dLon, times, tw };
}
