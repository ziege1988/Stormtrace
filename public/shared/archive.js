// Gewitter-Archiv: erkennt ein Gewitterereignis an deiner Station, sammelt Kennwerte,
// Zeitreihe und Radarbilder und entscheidet am Ende, ob es gespeichert wird.

const MIN = 60000;
const MAX_FRAMES = 48;       // max. 4 h Radar im 5-Minuten-Takt
const MAX_TIMELINE = 240;    // max. 8 h im 2-Minuten-Takt

export function newEvent(now) {
  return {
    id: `ev-${new Date(now).toISOString().replace(/[-:]/g, '').slice(0, 13)}`,
    start: now, end: now, lastActive: now, lastStrikeT: now - 30 * MIN,
    peakLevel: 0, peakScore: 0, strikesTotal: 0, maxRatePerMin: 0, maxStrikes10: 0, nearestKm: null,
    maxGustKmh: null, maxRainRate: null, rainStart: null, rainEnd: null, maxPressJump: 0, maxTempDrop: 0,
    tempStart: null, tempMin: null, hailMaxCm: 0, hailLabel: null, hailHints: [], jumps: 0, outflow: false,
    cell: null, motion: null, alerts: [], timeline: [], frames: [], radarMeta: null,
    forecasts: [], arrivalAt: null, arrivalBy: null,
  };
}

const maxN = (a, b) => (b == null ? a : a == null ? b : Math.max(a, b));
const minN = (a, b) => (b == null ? a : a == null ? b : Math.min(a, b));

// Aktualisiert das laufende Ereignis. radarFrame = { t, b64, meta } (optional)
export function updateEvent(ev, s, now, { minLevel = 3, radarFrame = null } = {}) {
  const L = s.lightning, S = s.station;
  if (!ev) {
    if (!L.active) return { ev: null, finished: null };
    ev = newEvent(now);
  }
  const newStrikes = (L.events || []).filter((e) => e.t > ev.lastStrikeT);
  for (const e of newStrikes) { ev.strikesTotal += e.n; ev.lastStrikeT = Math.max(ev.lastStrikeT, e.t); }
  if (L.active) ev.lastActive = now;
  ev.end = now;
  ev.peakLevel = Math.max(ev.peakLevel, s.level);
  ev.peakScore = Math.max(ev.peakScore, s.score);
  ev.maxRatePerMin = Math.max(ev.maxRatePerMin, L.ratePerMin || 0);
  ev.maxStrikes10 = Math.max(ev.maxStrikes10, L.strikes10 || 0);
  ev.nearestKm = minN(ev.nearestKm, L.nearest10Km ?? L.nearestKm);
  ev.maxGustKmh = maxN(ev.maxGustKmh, maxN(S.gustKmh, S.gustMax10));
  ev.maxRainRate = maxN(ev.maxRainRate, S.rainRate);
  // Regensumme über Zuwächse des Ereigniszählers der Station (Ersatz: Tageszähler). Springt ein Zähler zurück
  // (Mitternacht oder neues Regenereignis), zählt der neue Stand als Zuwachs – so stimmt die Summe auch über 0 Uhr.
  const rc = S.rainEvent != null ? { src: 'event', v: S.rainEvent } : S.rainDaily != null ? { src: 'daily', v: S.rainDaily } : null;
  if (rc) {
    ev.rainAcc ??= 0;
    const prev = ev.rainPrev;
    if (prev && prev.src === rc.src) ev.rainAcc += rc.v >= prev.v ? rc.v - prev.v : rc.v;
    ev.rainPrev = rc;
  }
  ev.maxPressJump = Math.max(ev.maxPressJump, S.pressJump || 0);
  ev.maxTempDrop = Math.max(ev.maxTempDrop, S.tempDrop || 0);
  if (ev.tempStart == null) ev.tempStart = S.tempC;
  ev.tempMin = minN(ev.tempMin, S.tempC);
  if (s.hail.maxCm > ev.hailMaxCm) { ev.hailMaxCm = s.hail.maxCm; ev.hailLabel = s.hail.label; }
  for (const h of s.hail.hints || []) if (!ev.hailHints.includes(h)) ev.hailHints.push(h);
  if (L.jump) ev.jumps += 1;
  if (S.outflow) ev.outflow = true;
  if (s.radar?.stormCell && (!ev.cell || s.radar.stormCell.maxMmH >= ev.cell.maxMmH)) ev.cell = s.radar.stormCell;
  if (s.radar?.motion) ev.motion = s.radar.motion;
  for (const a of s.alerts || []) if (!ev.alerts.some((x) => x.id === a.id)) ev.alerts.push({ id: a.id, event: a.event, severity: a.severity });

  // Prognose-Check: vorhergesagte Ankunft merken (max. alle 4 min) und echte Ankunft an der Station feststellen
  ev.forecasts ||= []; 
  if (s.eta && s.eta.minutes > 0 && s.eta.minutes <= 90 && ev.arrivalAt == null) {
    const lastF = ev.forecasts[ev.forecasts.length - 1];
    if (!lastF || now - lastF.t >= 4 * MIN) ev.forecasts.push({ t: now, at: s.eta.at, src: s.eta.source, lo: s.eta.lo, hi: s.eta.hi, raw: (s.eta.all || []).map((x) => ({ k: x.key, at: now + x.raw * MIN })).filter((x) => x.k) });
    if (ev.forecasts.length > 40) ev.forecasts.splice(1, 1); // erste Prognose behalten
  }
  if (ev.arrivalAt == null) {
    const by = S.raining || (S.rainRate ?? 0) >= 0.5 ? 'Regenbeginn' : S.outflow ? 'Böenfront' : (L.nearest10Km ?? 99) <= 3 ? 'Blitze ≤ 3 km' : null;
    if (by) { ev.arrivalAt = now; ev.arrivalBy = by; }
  }

  ev.timeline.push({
    t: now, lv: s.level, sc: s.score, d: L.nearest10Km ?? null, n10: L.strikes10, r: L.ratePerMin,
    g: maxN(S.gustKmh, S.gustMax10), rr: S.rainRate, T: S.tempC, p: S.pressHpa,
  });
  if (ev.timeline.length > MAX_TIMELINE) ev.timeline.splice(0, ev.timeline.length - MAX_TIMELINE);

  if (radarFrame && (!ev.frames.length || radarFrame.t - ev.frames[ev.frames.length - 1].t >= 4 * MIN)) {
    ev.frames.push({ t: radarFrame.t, b64: radarFrame.b64 });
    if (radarFrame.meta) ev.radarMeta = radarFrame.meta;
    if (ev.frames.length > MAX_FRAMES) ev.frames.splice(0, ev.frames.length - MAX_FRAMES);
  }

  // Ende: 30 min ohne Blitz (30/30-Regel)
  if (!L.active && now - ev.lastActive >= 0 && now - ev.lastStrikeT >= 30 * MIN) {
    const keep = ev.peakLevel >= minLevel;
    return { ev: null, finished: keep ? summarize(ev) : null, discarded: !keep };
  }
  return { ev, finished: null };
}

export function summarize(ev) {
  const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
  const strikeEnd = Math.min(ev.end, ev.lastStrikeT + 5 * MIN);
  return {
    id: ev.id, start: ev.start, end: strikeEnd, durationMin: Math.round((strikeEnd - ev.start) / MIN),
    peakLevel: ev.peakLevel, peakScore: ev.peakScore,
    strikesTotal: ev.strikesTotal, maxRatePerMin: r1(ev.maxRatePerMin), maxStrikes10: ev.maxStrikes10, nearestKm: ev.nearestKm,
    maxGustKmh: r1(ev.maxGustKmh), maxRainRate: r1(ev.maxRainRate),
    rainSumMm: ev.rainAcc != null ? r1(ev.rainAcc) : ev.rainStart != null && ev.rainEnd != null ? r1(Math.max(0, ev.rainEnd - ev.rainStart)) : null,
    maxPressJump: r1(ev.maxPressJump), maxTempDrop: r1(ev.maxTempDrop), tempStart: ev.tempStart, tempMin: ev.tempMin,
    hailMaxCm: ev.hailMaxCm, hailLabel: ev.hailLabel, hailHints: ev.hailHints, jumps: ev.jumps, outflow: ev.outflow,
    cell: ev.cell, motion: ev.motion, alerts: ev.alerts,
    frameCount: ev.frames.length,
    forecastCheck: forecastCheck(ev),
    // nachträglich vom Nutzer ergänzbar
    hailMeasuredCm: null, damage: null, note: null,
    timeline: ev.timeline, frames: ev.frames, radarMeta: ev.radarMeta,
  };
}

// Vergleich Prognose ↔ Wirklichkeit. Bewertet wird die erste Prognose, die 10–60 min vor der echten Ankunft
// abgegeben wurde (das ist die, nach der man handelt), dazu die erste Prognose überhaupt.
export function forecastCheck(ev) {
  const F = ev.forecasts || [];
  if (!F.length && ev.arrivalAt == null) return null;
  if (ev.arrivalAt == null) return { result: 'vorbeigezogen', forecasts: F.length, firstAt: F[0]?.at ?? null };
  const lead = F.filter((f) => f.t <= ev.arrivalAt - 10 * MIN && f.t >= ev.arrivalAt - 60 * MIN);
  const pick = lead[0] || F.filter((f) => f.t < ev.arrivalAt)[0];
  if (!pick) return { result: 'ohne Vorwarnung', arrivalAt: ev.arrivalAt, arrivalBy: ev.arrivalBy, forecasts: 0 };
  const errMin = Math.round((ev.arrivalAt - pick.at) / MIN); // + = kam später als vorhergesagt
  // Fehler je Einzelquelle ohne Korrektur → Grundlage fürs Lernen
  const bySrc = {};
  for (const r of pick.raw || []) bySrc[r.k] = Math.round((ev.arrivalAt - r.at) / MIN);
  const actualMin = Math.round((ev.arrivalAt - pick.t) / MIN);
  const inRange = pick.lo != null ? actualMin >= pick.lo && actualMin <= pick.hi : null; // lag die echte Ankunft in der angezeigten Spanne?
  return {
    bySrc, inRange, lo: pick.lo ?? null, hi: pick.hi ?? null,
    result: Math.abs(errMin) <= 10 ? 'Treffer' : errMin > 0 ? 'später' : 'früher',
    arrivalAt: ev.arrivalAt, arrivalBy: ev.arrivalBy, predictedAt: pick.at, madeAt: pick.t, leadMin: Math.round((ev.arrivalAt - pick.t) / MIN),
    errMin, source: pick.src, forecasts: F.length,
  };
}

// Gesamtbilanz über alle archivierten Gewitter
export function forecastStats(events) {
  const C = events.map((e) => e.forecastCheck).filter(Boolean);
  const timed = C.filter((c) => c.errMin != null);
  const mae = timed.length ? Math.round(timed.reduce((a, c) => a + Math.abs(c.errMin), 0) / timed.length) : null;
  const bias = timed.length ? Math.round(timed.reduce((a, c) => a + c.errMin, 0) / timed.length) : null;
  return {
    n: C.length, timed: timed.length, hits: C.filter((c) => c.result === 'Treffer').length,
    missed: C.filter((c) => c.result === 'ohne Vorwarnung').length, passed: C.filter((c) => c.result === 'vorbeigezogen').length,
    inRange: C.filter((c) => c.inRange === true).length, withRange: C.filter((c) => c.inRange != null).length,
    mae, bias, leadAvg: timed.length ? Math.round(timed.reduce((a, c) => a + c.leadMin, 0) / timed.length) : null,
  };
}

export function eventTitle(e) {
  const d = new Date(e.start);
  return `${d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}`;
}
