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
  return { w, h, home: { x: pos.x, y: pos.y }, frames };
}

// Zellen (zusammenhängende Pixel ≥ Schwelle) finden – 4er-Nachbarschaft, iterativ
export function findCells(grid, frame, thresholdMmH = 20, maxDistKm = 80) {
  const { w, h, home } = grid; const d = frame.data;
  const thr = Math.ceil((thresholdMmH * 100) / 12);
  const seen = new Uint8Array(w * h); const cells = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || d[i] < thr) continue;
    const stack = [i]; seen[i] = 1;
    let n = 0, sx = 0, sy = 0, sw = 0, max = 0, minDist = Infinity;
    while (stack.length) {
      const j = stack.pop(); const x = j % w, y = (j - x) / w;
      const wt = d[j]; n++; sx += x * wt; sy += y * wt; sw += wt; if (wt > max) max = wt;
      const dist = Math.hypot(x - home.x, y - home.y); if (dist < minDist) minDist = dist;
      for (const k of [j - 1, j + 1, j - w, j + w]) {
        if (k < 0 || k >= w * h || seen[k] || d[k] < thr) continue;
        if ((k === j - 1 && x === 0) || (k === j + 1 && x === w - 1)) continue;
        seen[k] = 1; stack.push(k);
      }
    }
    if (n < 2) continue;
    const cx = sx / sw, cy = sy / sw;
    const dx = cx - home.x, dy = home.y - cy; // Zeile 0 = Norden
    const distKm = Math.hypot(dx, dy);
    if (distKm > maxDistKm) continue;
    cells.push({ x: cx, y: cy, distKm, edgeKm: minDist, bearing: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360, areaKm2: n, maxMmH: RATE(max) });
  }
  return cells.sort((a, b) => a.edgeKm - b.edgeKm);
}

function maxNear(grid, frame, radiusKm) {
  const { w, h, home } = grid; let m = 0;
  const r = Math.ceil(radiusKm);
  for (let y = Math.max(0, Math.floor(home.y - r)); y <= Math.min(h - 1, Math.ceil(home.y + r)); y++)
    for (let x = Math.max(0, Math.floor(home.x - r)); x <= Math.min(w - 1, Math.ceil(home.x + r)); x++)
      if (Math.hypot(x - home.x, y - home.y) <= radiusKm) m = Math.max(m, frame.data[y * w + x]);
  return RATE(m);
}

// Gesamtauswertung: aktuelle Zellen, Blitzzelle (Fusion mit Stationsentfernung), Zugbahn, Ankunftszeiten
export function analyzeRadar(grid, now = Date.now(), { strikeDistKm = null } = {}) {
  if (!grid || !grid.frames.length) return { available: false };
  const obs = grid.frames.filter((f) => f.t <= now + 150000);
  const fc = grid.frames.filter((f) => f.t > now + 150000);
  const latest = obs[obs.length - 1] || grid.frames[0];
  const cells = findCells(grid, latest, 20);

  // Blitzzelle: Zelle, deren Rand/Zentrum am besten zur gemessenen Blitzentfernung passt
  let stormCell = null;
  if (cells.length) {
    if (strikeDistKm != null) {
      const score = (c) => Math.min(Math.abs(c.edgeKm - strikeDistKm), Math.abs(c.distKm - strikeDistKm)) - Math.min(c.maxMmH, 100) / 50;
      const best = [...cells].sort((a, b) => score(a) - score(b))[0];
      if (Math.min(Math.abs(best.edgeKm - strikeDistKm), Math.abs(best.distKm - strikeDistKm)) <= 8) stormCell = { ...best, matchedLightning: true };
    }
    if (!stormCell) stormCell = { ...[...cells].sort((a, b) => b.maxMmH - a.maxMmH || a.distKm - b.distKm)[0], matchedLightning: false };
  }

  // Zugbahn: gleiche Zelle ~15 min früher suchen
  let motion = null;
  if (stormCell) {
    const prev = [...obs].reverse().find((f) => latest.t - f.t >= 10 * 60000 && latest.t - f.t <= 25 * 60000);
    if (prev) {
      const pc = findCells(grid, prev, 20, 120);
      const cand = pc.map((c) => ({ c, d: Math.hypot(c.x - stormCell.x, c.y - stormCell.y) })).filter((o) => o.d <= 25).sort((a, b) => a.d - b.d)[0];
      if (cand) {
        const dtH = (latest.t - prev.t) / 3600000;
        const u = (stormCell.x - cand.c.x) / dtH, v = (cand.c.y - stormCell.y) / dtH; // km/h
        const speed = Math.hypot(u, v);
        // Annäherungsgeschwindigkeit = Abnahme der Entfernung zum Zuhause
        const closing = (cand.c.distKm - stormCell.distKm) / dtH;
        motion = { speedKmh: Math.round(speed), dirToDeg: Math.round((Math.atan2(u, v) * 180 / Math.PI + 360) % 360), closingKmh: Math.round(closing) };
        if (closing > 3) motion.etaMin = Math.round((stormCell.edgeKm / closing) * 60);
      }
    }
  }

  const firstFc = (mmh) => { const f = fc.find((f) => maxNear(grid, f, 2) >= mmh); return f ? Math.max(0, Math.round((f.t - now) / 60000)) : null; };
  const peak = fc.reduce((m, f) => Math.max(m, maxNear(grid, f, 2)), 0);
  return {
    available: true,
    latestT: latest.t,
    frameCount: grid.frames.length,
    forecastFrames: fc.length,
    nowRateAtHome: Math.round(maxNear(grid, latest, 2) * 10) / 10,
    cells: cells.slice(0, 6).map((c) => ({ distKm: Math.round(c.distKm), edgeKm: Math.round(c.edgeKm), bearing: Math.round(c.bearing), areaKm2: c.areaKm2, maxMmH: Math.round(c.maxMmH) })),
    stormCell: stormCell && { distKm: Math.round(stormCell.distKm), edgeKm: Math.round(stormCell.edgeKm), bearing: Math.round(stormCell.bearing), maxMmH: Math.round(stormCell.maxMmH), areaKm2: stormCell.areaKm2, matchedLightning: stormCell.matchedLightning },
    motion,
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
