// Stormtrace – Rekorde am Wohnort.
// 1) Stations-Rekorde: laufend aus jedem Messwert (auch außerhalb von Gewittern), im Worker gespeichert.
// 2) Gewitter-Rekorde: aus den archivierten Gewittern berechnet.

// [Schlüssel, Bezeichnung, Einheit, 'max'|'min', Dezimalstellen, Wert aus status]
export const STATION_RECORDS = [
  ['gust', 'Stärkste Böe', 'km/h', 'max', 0, (s) => s.station.gustMax10 ?? s.station.gustKmh],
  ['rainRate', 'Höchste Regenrate', 'mm/h', 'max', 1, (s) => s.station.rainRate],
  ['rainDaily', 'Meister Regen an einem Tag', 'mm', 'max', 1, (s) => s.station.rainDaily],
  ['tempMax', 'Höchste Temperatur', '°C', 'max', 1, (s) => s.station.tempC],
  ['tempMin', 'Tiefste Temperatur', '°C', 'min', 1, (s) => s.station.tempC],
  ['pressMin', 'Tiefster Luftdruck', 'hPa', 'min', 1, (s) => s.station.pressHpa],
  ['pressMax', 'Höchster Luftdruck', 'hPa', 'max', 1, (s) => s.station.pressHpa],
  ['pressJump', 'Größter Drucksprung (15 min)', 'hPa', 'max', 1, (s) => s.station.pressJump],
  ['tempDrop', 'Größter Temperatursturz (20 min)', 'K', 'max', 1, (s) => s.station.tempDrop],
  ['strikes10', 'Meiste Blitze in 10 min', '', 'max', 0, (s) => s.lightning.strikes10],
  ['ratePerMin', 'Höchste Blitzrate', '/min', 'max', 1, (s) => s.lightning.ratePerMin],
  ['nearest', 'Nächster Blitz', 'km', 'min', 0, (s) => (s.lightning.active ? s.lightning.nearest10Km ?? s.lightning.nearestKm : null)],
  ['score', 'Höchster Intensitätsindex', '', 'max', 0, (s) => s.score],
];

export function updateStationRecords(rec, status, now = Date.now()) {
  const out = { since: rec?.since ?? now, values: { ...(rec?.values || {}) } };
  let changed = [];
  for (const [key, , , mode, , get] of STATION_RECORDS) {
    let v; try { v = get(status); } catch { v = null; }
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (mode === 'max' && v <= 0 && key !== 'tempMax') continue;
    const cur = out.values[key];
    if (!cur || (mode === 'max' ? v > cur.v : v < cur.v)) { out.values[key] = { v, t: now }; if (cur) changed.push(key); }
  }
  return { rec: out, changed };
}

// Gewitter-Rekorde aus Archiv-Zusammenfassungen
export const EVENT_RECORDS = [
  ['strikesTotal', 'Meiste Blitze pro Gewitter', '', 'max', 0],
  ['maxRatePerMin', 'Höchste Blitzrate', '/min', 'max', 1],
  ['maxStrikes10', 'Meiste Blitze in 10 min', '', 'max', 0],
  ['peakScore', 'Höchste Intensität (Index)', '', 'max', 0],
  ['maxGustKmh', 'Stärkste Böe', 'km/h', 'max', 0],
  ['maxRainRate', 'Höchste Regenintensität', 'mm/h', 'max', 1],
  ['rainSumMm', 'Meister Regen pro Gewitter', 'mm', 'max', 1],
  ['hail', 'Größter Hagel', 'cm', 'max', 1],
  ['durationMin', 'Längstes Gewitter', 'min', 'max', 0],
  ['nearestKm', 'Nächster Einschlag', 'km', 'min', 0],
  ['maxPressJump', 'Größter Drucksprung', 'hPa', 'max', 1],
  ['maxTempDrop', 'Größter Temperatursturz', 'K', 'max', 1],
];

export function eventRecords(events = []) {
  const rows = [];
  for (const [key, label, unit, mode, dec] of EVENT_RECORDS) {
    const val = (e) => (key === 'hail' ? e.hailMeasuredCm ?? (e.hailMaxCm >= 1 ? e.hailMaxCm : null) : e[key]);
    const list = events.map((e) => ({ e, v: val(e) })).filter((x) => typeof x.v === 'number' && Number.isFinite(x.v) && (mode === 'min' || x.v > 0))
      .sort((a, b) => (mode === 'max' ? b.v - a.v : a.v - b.v));
    rows.push({ key, label, unit, dec, best: list[0] || null, second: list[1] || null, measured: key === 'hail' && list[0]?.e.hailMeasuredCm != null });
  }
  return rows;
}

// Gewitter-Kennwerte nach Abschluss eines Gewitters (oder nach Nachtrag der Hagelgröße) in die Rekorde übernehmen
export function updateEventRecords(rec, ev, now = Date.now()) {
  const out = { since: rec?.since ?? now, values: { ...(rec?.values || {}) } };
  const t = ev.start ?? now;
  const set = (key, v) => { if (typeof v === 'number' && Number.isFinite(v) && v > 0 && (!out.values[key] || v > out.values[key].v)) out.values[key] = { v, t, id: ev.id }; };
  set('stormStrikes', ev.strikesTotal);
  set('stormRain', ev.rainSumMm);
  set('hail', ev.hailMeasuredCm);
  return out;
}

// Kompakte Übersicht: die wichtigsten Rekorde (Schlüssel, Bezeichnung, Einheit, Dezimalstellen)
export const RECORD_TILES = [
  ['gust', 'Böe', 'km/h', 0], ['rainRate', 'Regenrate', 'mm/h', 1], ['rainDaily', 'Regen/Tag', 'mm', 1],
  ['stormStrikes', 'Blitze/Gewitter', '', 0], ['ratePerMin', 'Blitzrate', '/min', 1], ['hail', 'Hagel gemessen', 'cm', 1],
  ['nearest', 'Nächster Blitz', 'km', 0], ['tempDrop', 'Temp.-Sturz', 'K', 1],
];
