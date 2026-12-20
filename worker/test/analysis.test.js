import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, strikeEvents, analyzeLightning } from '../../public/shared/analysis.js';
import { shipIndex, hailFromShip, computeEnv, windVector, vectorToDir } from '../../public/shared/env.js';
import { analyzeRadar, decodeBrightSky } from '../../public/shared/radar-core.js';
import { demoSamples, demoEnv, demoRadarGrid } from '../../public/shared/demo.js';
import { normalizeApiV3, normalizeIngest } from '../src/ecowitt.js';
import { decide } from '../src/notify.js';
import { deflateSync } from 'node:zlib';

const NOW = Date.parse('2026-07-15T15:30:00Z');
const MIN = 60000;

test('Blitzzähler-Reset wird erkannt', () => {
  const ev = strikeEvents([
    { t: 0, strikeCount: 50, strikeDistKm: 20 },
    { t: 1, strikeCount: 55, strikeDistKm: 18 },
    { t: 2, strikeCount: 3, strikeDistKm: 17 },
  ]);
  assert.deepEqual(ev.map((e) => e.n), [5, 3]);
});

test('Annäherung und Ankunftszeit aus Blitzentfernung', () => {
  const L = analyzeLightning(demoSamples(NOW), NOW);
  assert.equal(L.active, true);
  assert.equal(L.approach.state, 'nähert sich');
  assert.ok(L.approach.speedKmh > 15 && L.approach.speedKmh < 45, `speed ${L.approach.speedKmh}`);
  assert.ok(L.approach.etaMin > 0 && L.approach.etaMin < 40, `eta ${L.approach.etaMin}`);
});

test('Kein Gewitter -> Stufe 0', () => {
  const s = Array.from({ length: 20 }, (_, i) => ({ t: NOW - (40 - i * 2) * MIN, strikeCount: 0, strikeDistKm: 40, tempC: 20, pressHpa: 1015 }));
  const r = analyze({ samples: s, now: NOW });
  assert.equal(r.level, 0);
  assert.equal(r.headline, 'Keine Gewitter in Sicht');
});

test('Demo-Unwetter -> Stufe ≥ 4, Böenfront erkannt, Hagel', () => {
  const r = analyze({ samples: demoSamples(NOW), env: demoEnv(), now: NOW });
  assert.ok(r.level >= 4, `level ${r.level}`);
  assert.equal(r.station.outflow, true);
  assert.ok(r.hail.maxCm >= 2);
  assert.ok(r.score > 50);
  assert.ok(!r.reasons.some((x) => x.includes('?')), 'Begründungen vollständig');
  assert.equal(r.reasons.filter((x) => /Böe/.test(x)).length, 1, 'keine doppelten Böen-Gründe');
});

test('Radar: Zelle, Zugbahn und Nowcast-ETA', () => {
  const grid = demoRadarGrid(NOW, 60);
  const r = analyzeRadar(grid, NOW, { strikeDistKm: 16 });
  assert.equal(r.available, true);
  assert.ok(r.stormCell && r.stormCell.matchedLightning, 'Blitzzelle zugeordnet');
  assert.ok(Math.abs(r.stormCell.bearing - 245) < 25, `bearing ${r.stormCell.bearing}`);
  assert.ok(r.motion && Math.abs(r.motion.speedKmh - 41) < 10, `speed ${r.motion?.speedKmh}`);
  assert.ok(r.etaHeavyMin != null && r.etaHeavyMin > 5 && r.etaHeavyMin < 35, `eta ${r.etaHeavyMin}`);
});

test('Bright-Sky-Dekodierung (komprimiert, little endian)', async () => {
  const w = 5, h = 4; const arr = new Uint16Array(w * h).map((_, i) => i * 300);
  const b64 = deflateSync(Buffer.from(arr.buffer)).toString('base64');
  const g = await decodeBrightSky({ radar: [{ timestamp: '2026-07-15T15:30:00Z', precipitation_5: b64 }], bbox: [10, 20, 14, 25], latlon_position: { x: 2, y: 1.5 } });
  assert.equal(g.w, 5); assert.equal(g.h, 4);
  assert.equal(g.frames[0].data[7], 2100);
});

test('RADOLAN-Gittergeometrie: Pixelgröße und Drehung', async () => {
  const { gridGeometry } = await import('../../public/shared/radar-core.js');
  // echte Ecken eines Bright-Sky-Ausschnitts um Frankfurt (201 x 201 Pixel)
  const geo = gridGeometry({ coordinates: [[[7.29396, 50.93945], [7.41667, 49.22995], [10.01687, 49.26809], [10.01767, 50.97982]]] }, 201, 201);
  assert.ok(geo.kmPerPx > 0.93 && geo.kmPerPx < 0.97, `kmPerPx ${geo.kmPerPx}`);
  assert.ok(geo.rotDeg < 0 && geo.rotDeg > -4, `rot ${geo.rotDeg}`);
});

test('SHIP / Hagelklassen plausibel', () => {
  const s = shipIndex({ cape: 2500, mr: 12, lr75: 7.5, t500: -15, shear06: 22, freezingLevel: 3800 });
  assert.ok(s > 1 && s < 3, `ship ${s}`);
  assert.equal(hailFromShip(0.1).maxCm, 0);
  assert.equal(hailFromShip(1.5).maxCm, 5);
});

test('Windvektor-Richtung', () => {
  const v = windVector(10, 270); // Westwind -> bewegt sich nach Osten
  assert.ok(Math.abs(vectorToDir(v.u, v.v) - 90) < 1e-6);
});

test('Open-Meteo-Auswertung', () => {
  const times = Array.from({ length: 24 }, (_, i) => `2026-07-15T${String(i).padStart(2, '0')}:00`);
  const H = (v) => times.map(() => v);
  const om = { utc_offset_seconds: 7200, hourly: { time: times, cape: H(1800), lifted_index: H(-5), convective_inhibition: H(-20), wind_gusts_10m: H(15), weather_code: H(95), precipitation: H(0), freezing_level_height: H(3700), temperature_500hPa: H(-14), temperature_700hPa: H(1), temperature_850hPa: H(15), relative_humidity_850hPa: H(70), geopotential_height_500hPa: H(5700), geopotential_height_700hPa: H(3100), wind_speed_500hPa: H(20), wind_direction_500hPa: H(240), wind_speed_700hPa: H(14), wind_direction_700hPa: H(235), wind_speed_850hPa: H(8), wind_direction_850hPa: H(220), wind_speed_10m: H(3), wind_direction_10m: H(180) } };
  const e = computeEnv(om, NOW);
  assert.equal(e.potential, 3);
  assert.equal(e.stormMotion.fromName, 'SW');
  assert.ok(e.shear06 > 15);
});

test('Ecowitt API v3 + Upload normalisieren', () => {
  const api = { code: 0, msg: 'success', data: {
    outdoor: { temperature: { time: '1752593400', unit: '℃', value: '24.5' }, humidity: { unit: '%', value: '61' } },
    wind: { wind_speed: { unit: 'km/h', value: '12.2' }, wind_gust: { unit: 'km/h', value: '30.1' }, wind_direction: { unit: 'º', value: '250' } },
    pressure: { relative: { unit: 'hPa', value: '1007.2' } },
    rainfall: { rain_rate: { unit: 'mm/hr', value: '3.2' }, daily: { unit: 'mm', value: '4.1' } },
    lightning: { distance: { unit: 'km', value: '14' }, count: { unit: '', value: '37' } },
  } };
  const n = normalizeApiV3(api, NOW);
  assert.equal(n.tempC, 24.5); assert.equal(n.strikeDistKm, 14); assert.equal(n.strikeCount, 37); assert.equal(n.gustKmh, 30.1);
  const u = normalizeIngest({ tempf: '77', windgustmph: '20', baromrelin: '29.92', lightning: '12', lightning_num: '40', lightning_time: '1752593000', rainratein: '0.5' }, NOW);
  assert.equal(u.tempC, 25); assert.equal(u.gustKmh, 32.2); assert.equal(u.pressHpa, 1013.2); assert.equal(u.rainRateMmH, 12.7);
});

test('Benachrichtigungen: Eskalation, keine Wiederholung, Entwarnung', () => {
  const s1 = analyze({ samples: demoSamples(NOW), env: demoEnv(), now: NOW });
  const a = decide(s1, {}, NOW, { quietHours: '' });
  assert.ok(a.messages.some((m) => m.kind === 'level' && m.priority === 5));
  const b = decide(s1, a.state, NOW + 2 * MIN);
  assert.equal(b.messages.filter((m) => m.kind === 'level').length, 0, 'keine Doppelmeldung');
  const calm = analyze({ samples: [{ t: NOW + 60 * MIN, strikeCount: 999, strikeDistKm: 40 }, { t: NOW + 62 * MIN, strikeCount: 999, strikeDistKm: 40 }], now: NOW + 62 * MIN });
  const c = decide(calm, b.state, NOW + 62 * MIN);
  assert.ok(c.messages.some((m) => m.kind === 'allclear'));
});

test('Ruhezeit filtert niedrige Prioritäten', () => {
  const s = analyze({ samples: demoSamples(NOW), env: demoEnv(), now: NOW });
  const night = Date.parse('2026-07-15T23:30:00Z');
  const r = decide({ ...s, level: 2, levelName: 'x', emoji: '', headline: '' }, {}, night, { quietHours: '0-6' });
  assert.ok(r.messages.length > 0 && r.messages.every((m) => m.priority >= 4), 'nur dringende Meldungen nachts');
  assert.ok(!r.messages.some((m) => m.kind === 'level'));
});
