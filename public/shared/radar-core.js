// Stormtrace – eigenes Regionalradar auf Basis von DWD-RADOLAN (über Bright Sky, kostenlos).
// Bright Sky /radar: 1-km-Raster, 5-Minuten-Takt, inkl. Nowcast bis +2 h.
// Werte: 0,01 mm pro 5 Minuten  ->  mm/h = v * 12 / 100.

export const RATE = (v) => (v * 12) / 100;

export function brightSkyRadarUrl(lat, lon, distanceKm, now = Date.now(), pastMin = 60, futureMin = 120) {
  const p = new URLSearchParams({
    lat: String(lat), lon: String(lon), distance: String(Math.round(distanceKm * 1000)),
    date: new Date(now - pastMin * 60000).toISOString(),
    last_date: new Date(now + futureMin * 60000).toISOString(),
    format: 'compressed',
  });
  return `https://api.brightsky.dev/radar?${p}`;
}

function b64ToBytes(b64) {
  if (typeof atob === 'function') {
    const s = atob(b64); const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate'); // zlib-Format
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toUint16LE(bytes) {
  const n = bytes.length >> 1; const out = new Uint16Array(n);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < n; i++) out[i] = dv.getUint16(i * 2, true);
  return out;
}

// Rastergröße aus bbox ableiten (inklusiv/exklusiv ist nicht dokumentiert -> beides probieren)
function inferShape(n, bbox, distanceKm) {
  if (Array.isArray(bbox) && bbox.length === 4) {
    const [top, left, bottom, right] = bbox;
    for (const dh of [0, 1]) for (const dw of [0, 1]) {
      const h = Math.abs(bottom - top) + dh, w = Math.abs(right - left) + dw;
      if (w * h === n) return { w, h };
    }
  }
  const s = Math.round(Math.sqrt(n));
  if (s * s === n) return { w: s, h: s };
  if (distanceKm) { const w = 2 * Math.round(distanceKm) + 1; if (n % w === 0) return { w, h: n / w }; }
  throw new Error('Radar-Rastergröße unbekannt');
}

// Bright-Sky-Antwort -> { w, h, home:{x,y}, frames:[{t, data:Uint16Array}] }
export async function decodeBrightSky(json, distanceKm) {
  const frames = [];
  let w = 0, h = 0;
  for (const r of json.radar || []) {
    const p = r.precipitation_5;
    let data;
    if (Array.isArray(p)) {
      h = p.length; w = p[0]?.length || 0;
      data = new Uint16Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = p[y][x];
    } else if (typeof p === 'string') {
      let bytes = b64ToBytes(p);
      try { bytes = await inflate(bytes); } catch { /* format=bytes: nicht komprimiert */ }
      data = toUint16LE(bytes);
      if (!w) ({ w, h } = inferShape(data.length, json.bbox, distanceKm));
    } else continue;
    frames.push({ t: Date.parse(r.timestamp), data });
  }
  frames.sort((a, b) => a.t - b.t);
  const pos = json.latlon_position || { x: (w - 1) / 2, y: (h - 1) / 2 };
  return { w, h, home: { x: pos.x, y: pos.y }, frames, ...gridGeometry(json.geometry, w, h) };
}

const R_EARTH = 6371;
function distKmLL(a, b) {
  const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(q));
}

// Ecken des (polarstereografischen) RADOLAN-Ausschnitts -> Pixelgröße und Drehung gegenüber geografisch Nord
export function gridGeometry(geometry, w, h) {
  const pts = geometry?.coordinates?.[0];
  if (!Array.isArray(pts) || pts.length < 4) return { kmPerPx: 1, rotDeg: 0, corners: null };
  const byLat = [...pts.slice(0, 4)].sort((a, b) => b[1] - a[1]);
  const [tl, tr] = byLat.slice(0, 2).sort((a, b) => a[0] - b[0]);
  const [bl, br] = byLat.slice(2, 4).sort((a, b) => a[0] - b[0]);
  const kmPerPx = (distKmLL(tl, bl) + distKmLL(tr, br)) / 2 / Math.max(1, h - 1);
  // Gitter-Nord (bl -> tl) relativ zu geografisch Nord
  const mid = ((tl[1] + bl[1]) / 2) * Math.PI / 180;
  const dx = (tl[0] - bl[0]) * Math.cos(mid), dy = tl[1] - bl[1];
  const rotDeg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return { kmPerPx, rotDeg, corners: { tl, tr, bl, br } };
}

// Zellen (zusammenhängende Pixel ≥ Schwelle) finden – 4er-Nachbarschaft, iterativ
export function findCells(grid, frame, thresholdMmH = 20, maxDistKm = 80) {
  const { w, h, home } = grid; const d = frame.data;
  const k = grid.kmPerPx || 1, rot = grid.rotDeg || 0;
  const thr = Math.ceil((thresholdMmH * 100) / 12);
  const seen = new Uint8Array(w * h); const cells = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || d[i] < thr) continue;
    const stack = [i]; seen[i] = 1;
    let n = 0, sx = 0, sy = 0, sw = 0, max = 0, minDist = Infinity;
    while (stack.length) {
      const j = stack.pop(); const x = j % w, y = (j - x) / w;
      const wt = d[j]; n++; sx += x * wt; sy += y * wt; sw += wt; if (wt > max) max = wt;
      const dist = Math.hypot(x - home.x, y - home.y) * k; if (dist < minDist) minDist = dist;
      for (const k of [j - 1, j + 1, j - w, j + w]) {
        if (k < 0 || k >= w * h || seen[k] || d[k] < thr) continue;
        if ((k === j - 1 && x === 0) || (k === j + 1 && x === w - 1)) continue;
        seen[k] = 1; stack.push(k);
      }
    }
    if (n < 2) continue;
    const cx = sx / sw, cy = sy / sw;
    const dx = cx - home.x, dy = home.y - cy; // Zeile 0 = Norden
    const distKm = Math.hypot(dx, dy) * k;
    if (distKm > maxDistKm) continue;
    cells.push({ x: cx, y: cy, distKm, edgeKm: minDist, bearing: (Math.atan2(dx, dy) * 180 / Math.PI + rot + 360) % 360, areaKm2: Math.round(n * k * k), maxMmH: RATE(max) });
  }
  return cells.sort((a, b) => a.edgeKm - b.edgeKm);
}

function maxNear(grid, frame, radiusKmIn) {
  const { w, h, home } = grid; let m = 0;
  const radiusKm = radiusKmIn / (grid.kmPerPx || 1);
  const r = Math.ceil(radiusKm);
  for (let y = Math.max(0, Math.floor(home.y - r)); y <= Math.min(h - 1, Math.ceil(home.y + r)); y++)
    for (let x = Math.max(0, Math.floor(home.x - r)); x <= Math.min(w - 1, Math.ceil(home.x + r)); x++)
      if (Math.hypot(x - home.x, y - home.y) <= radiusKm) m = Math.max(m, frame.data[y * w + x]);
  return RATE(m);
}

// Gitterpunkt -> km Ost/Nord relativ zum Zuhause (berücksichtigt Drehung des RADOLAN-Gitters)
export function gridToKm(grid, x, y) {
  const k = grid.kmPerPx || 1, r = ((grid.rotDeg || 0) * Math.PI) / 180;
  const dx = (x - grid.home.x) * k, dy = (grid.home.y - y) * k;
  return { e: dx * Math.cos(r) + dy * Math.sin(r), n: -dx * Math.sin(r) + dy * Math.cos(r) };
}

// Zelle über mehrere Bilder zurückverfolgen (Schritte ~10 min, max. 30 min) -> vergangene Positionen + Zugvektor
function trackCell(grid, obs, latest, cell, cache) {
  const k = grid.kmPerPx || 1;
  const past = []; let cur = cell;
  for (const back of [10, 20, 30]) {
    const f = [...obs].reverse().find((fr) => latest.t - fr.t >= back * 60000 - 60000 && latest.t - fr.t <= back * 60000 + 6 * 60000);
    if (!f) break;
    if (!cache.has(f)) cache.set(f, findCells(grid, f, 15, 140));
    const best = cache.get(f).map((c) => ({ c, d: Math.hypot(c.x - cur.x, c.y - cur.y) * k })).filter((o) => o.d <= 14).sort((a, b) => a.d - b.d)[0];
    if (!best) break;
    past.push({ t: f.t, ...gridToKm(grid, best.c.x, best.c.y) });
    cur = best.c;
  }
  if (!past.length) return { past, motion: null };
  const p0 = gridToKm(grid, cell.x, cell.y), old = past[past.length - 1];
  const dtH = (latest.t - old.t) / 3600000;
  const u = (p0.e - old.e) / dtH, v = (p0.n - old.n) / dtH; // km/h
  const speed = Math.hypot(u, v);
  const oldDist = Math.hypot(old.e, old.n);
  const closing = (oldDist - Math.hypot(p0.e, p0.n)) / dtH;
  const motion = { speedKmh: Math.round(speed), dirToDeg: Math.round((Math.atan2(u, v) * 180 / Math.PI + 360) % 360), u, v, closingKmh: Math.round(closing), steps: past.length };
  if (closing > 3) motion.etaMin = Math.round((cell.edgeKm / closing) * 60);
  // Trifft die verlängerte Zugbahn das Zuhause? (kleinster Abstand der Bahn in den nächsten 2 h)
  if (speed > 3) {
    const tMin = Math.max(0, Math.min(2, -(p0.e * u + p0.n * v) / (speed * speed)));
    motion.missKm = Math.round(Math.hypot(p0.e + u * tMin, p0.n + v * tMin));
  }
  return { past, motion };
}

// Gesamtauswertung: aktuelle Zellen, Blitzzelle (Fusion mit Stationsentfernung), Zugbahnen, Ankunftszeiten
export function analyzeRadar(grid, now = Date.now(), { strikeDistKm = null } = {}) {
  if (!grid || !grid.frames.length) return { available: false };
  const obs = grid.frames.filter((f) => f.t <= now + 150000);
  const fc = grid.frames.filter((f) => f.t > now + 150000);
  const latest = obs[obs.length - 1] || grid.frames[0];
  const cells = findCells(grid, latest, 20);

  // Blitzzelle: Zelle, deren Rand/Zentrum am besten zur gemessenen Blitzentfernung passt
  let storm = null, matched = false;
  if (cells.length) {
    if (strikeDistKm != null) {
      const score = (c) => Math.min(Math.abs(c.edgeKm - strikeDistKm), Math.abs(c.distKm - strikeDistKm)) - Math.min(c.maxMmH, 100) / 50;
      const best = [...cells].sort((a, b) => score(a) - score(b))[0];
      if (Math.min(Math.abs(best.edgeKm - strikeDistKm), Math.abs(best.distKm - strikeDistKm)) <= 8) { storm = best; matched = true; }
    }
    if (!storm) storm = [...cells].sort((a, b) => b.maxMmH - a.maxMmH || a.distKm - b.distKm)[0];
  }

  // Zugbahn je Zelle (bis 8 Zellen)
  const cache = new Map();
  const top = cells.slice(0, 8);
  if (storm && !top.includes(storm)) top.push(storm);
  const out = top.map((c) => {
    const { past, motion } = trackCell(grid, obs, latest, c, cache);
    const p = gridToKm(grid, c.x, c.y);
    return { distKm: Math.round(c.distKm), edgeKm: Math.round(c.edgeKm), bearing: Math.round(c.bearing), areaKm2: c.areaKm2, maxMmH: Math.round(c.maxMmH),
      e: Math.round(p.e * 10) / 10, n: Math.round(p.n * 10) / 10, motion, past: past.map((q) => ({ t: q.t, e: Math.round(q.e * 10) / 10, n: Math.round(q.n * 10) / 10 })), storm: c === storm, lightning: c === storm && matched };
  });
  // Zellen ohne eigene Verfolgung: Median-Zug der übrigen als Schätzung
  const tracked = out.filter((c) => c.motion && c.motion.steps >= 1);
  if (tracked.length) {
    const med = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const mu = med(tracked.map((c) => c.motion.u)), mv = med(tracked.map((c) => c.motion.v));
    for (const c of out) if (!c.motion) c.motion = { speedKmh: Math.round(Math.hypot(mu, mv)), dirToDeg: Math.round((Math.atan2(mu, mv) * 180 / Math.PI + 360) % 360), u: mu, v: mv, estimated: true };
  }
  for (const c of out) if (c.motion) { c.motion.u = Math.round(c.motion.u * 10) / 10; c.motion.v = Math.round(c.motion.v * 10) / 10; }
  const sc = out.find((c) => c.storm) || null;

  const firstFc = (mmh) => { const f = fc.find((f) => maxNear(grid, f, 2) >= mmh); return f ? Math.max(0, Math.round((f.t - now) / 60000)) : null; };
  const peak = fc.reduce((m, f) => Math.max(m, maxNear(grid, f, 2)), 0);
  return {
    available: true,
    latestT: latest.t,
    frameCount: grid.frames.length,
    forecastFrames: fc.length,
    nowRateAtHome: Math.round(maxNear(grid, latest, 2) * 10) / 10,
    cells: out.sort((a, b) => a.edgeKm - b.edgeKm),
    stormCell: sc && { distKm: sc.distKm, edgeKm: sc.edgeKm, bearing: sc.bearing, maxMmH: sc.maxMmH, areaKm2: sc.areaKm2, e: sc.e, n: sc.n, matchedLightning: sc.lightning },
    motion: sc?.motion && !sc.motion.estimated ? sc.motion : null,
    etaRainMin: firstFc(0.5),
    etaHeavyMin: firstFc(15),
    peakForecastMmH: Math.round(peak),
  };
}

// Farbskala (mm/h) für die Darstellung
export const RADAR_SCALE = [
  [0.1, [120, 200, 255, 90]], [0.5, [80, 170, 255, 150]], [1, [40, 130, 240, 180]], [2, [30, 190, 90, 190]],
  [5, [250, 230, 50, 200]], [10, [255, 160, 20, 210]], [20, [240, 60, 30, 220]], [40, [200, 20, 120, 230]], [70, [160, 60, 255, 240]], [100, [255, 255, 255, 250]],
];
export function rateColor(mmh) {
  let c = null; for (const [t, col] of RADAR_SCALE) if (mmh >= t) c = col; return c;
}
