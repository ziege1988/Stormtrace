import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../../public/shared/analysis.js';
import { analyzeRadar } from '../../public/shared/radar-core.js';
import { buildProfiles, kinematics } from '../../public/shared/env.js';
import { demoSamples, demoEnv, demoRadarGrid, demoProfiles } from '../../public/shared/demo.js';
import { rotationEstimate, chaserParams, paramClass } from '../../public/shared/storm.js';
import { updateStationRecords, eventRecords, updateEventRecords } from '../../public/shared/records.js';

const NOW = Date.parse('2026-07-15T15:30:00Z');

function demoStatus() {
  const samples = demoSamples(NOW), grid = demoRadarGrid(NOW, 100);
  const env = { ...demoEnv(), ...demoProfiles(buildProfiles, kinematics, NOW) };
  const pre = analyze({ samples, env, now: NOW });
  const radar = analyzeRadar(grid, NOW, { strikeDistKm: pre.lightning.nearest10Km });
  return { s: analyze({ samples, env, radar, now: NOW }), radar };
}

test('Radar: Zugbahn je Zelle (Richtung ONO, ~41 km/h) mit Vergangenheit', () => {
  const { radar } = demoStatus();
  const tracked = radar.cells.filter((c) => c.motion && !c.motion.estimated);
  assert.ok(tracked.length >= 3, 'mehrere Zellen verfolgt');
  for (const c of tracked) {
    assert.ok(Math.abs(c.motion.dirToDeg - 65) <= 20, `Richtung ${c.motion.dirToDeg}`);
    assert.ok(c.motion.speedKmh >= 30 && c.motion.speedKmh <= 55, `Tempo ${c.motion.speedKmh}`);
    assert.ok(c.past.length >= 1);
  }
  assert.ok(radar.cells.some((c) => c.storm));
});

test('Rotationsabschätzung: Superzellen-Umfeld -> mindestens mäßig, ohne CAPE gedeckelt', () => {
  const { s } = demoStatus();
  const sc = s.radar.cells.find((c) => c.storm);
  assert.ok(sc.rotation.level >= 2, `Stufe ${sc.rotation.level}`);
  const weak = rotationEstimate(sc, { ...s.env, capeMax12: 100 });
  assert.ok(weak.level === 0);
  assert.equal(rotationEstimate(sc, null).level, 0);
});

test('Stormchaser-Parameter plausibel', () => {
  const { s } = demoStatus();
  const p = s.chaser;
  assert.ok(p.scp > 1 && p.stp >= 0 && p.shear06kn > 30);
  assert.equal(p.lcl, s.env.thermo.ml.lcl); // Wolkenbasis jetzt aus der durchmischten Schicht
  assert.equal(paramClass('cape', 2100), 3);
  assert.equal(paramClass('li', -6.2), 3);
  assert.equal(paramClass('cape', null), -1);
  assert.equal(chaserParams(null, null), null);
});

test('Rekorde: Station fortschreiben und Gewitter-Rekorde', () => {
  const mk = (g, T) => ({ station: { gustKmh: g, gustMax10: g, tempC: T, rainRate: 0, pressHpa: 1010, pressJump: 0, tempDrop: 0 }, lightning: { strikes10: 0, ratePerMin: 0, active: false }, score: 0 });
  let r = updateStationRecords(null, mk(40, 20), 1).rec;
  r = updateStationRecords(r, mk(70, 25), 2).rec;
  const u = updateStationRecords(r, mk(50, 10), 3);
  assert.equal(u.rec.values.gust.v, 70); assert.equal(u.rec.values.gust.t, 2);
  assert.equal(u.rec.values.tempMax.v, 25); assert.equal(u.rec.values.tempMin.v, 10);
  assert.deepEqual(u.changed, ['tempMin']);
  assert.equal(u.rec.since, 1);
  const rows = eventRecords([{ id: 'a', start: 1, strikesTotal: 100, hailMaxCm: 2, nearestKm: 5 }, { id: 'b', start: 2, strikesTotal: 300, hailMeasuredCm: 1.5, nearestKm: 2 }]);
  const get = (k) => rows.find((x) => x.key === k);
  assert.equal(get('strikesTotal').best.e.id, 'b');
  assert.equal(get('nearestKm').best.v, 2);
  assert.equal(get('hail').best.v, 2);
});

test('Rekorde: Gewitter-Kennwerte überschreiben nur bei neuem Höchstwert', () => {
  let r = updateEventRecords(null, { id: 'a', start: 10, strikesTotal: 200, rainSumMm: 12, hailMeasuredCm: null }, 10);
  r = updateEventRecords(r, { id: 'b', start: 20, strikesTotal: 150, rainSumMm: 30, hailMeasuredCm: 2.5 }, 20);
  assert.equal(r.values.stormStrikes.v, 200); assert.equal(r.values.stormStrikes.id, 'a');
  assert.equal(r.values.stormRain.v, 30); assert.equal(r.values.hail.v, 2.5);
});

test('Höhenwinde in Worten', async () => {
  const { windSummary } = await import('../../public/shared/windtext.js');
  const { kinematics } = await import('../../public/shared/env.js');
  const mk = (z, dir, kmh) => ({ z, dir, spd: kmh / 3.6 });
  const strong = [mk(10, 135, 15), mk(800, 180, 40), mk(1500, 200, 50), mk(3000, 230, 70), mk(5500, 250, 90), mk(6500, 255, 100), mk(9000, 260, 120)];
  const w = windSummary(strong, kinematics(strong), 1500);
  assert.match(w.lead, /^Am Boden Südost 15 km\/h/);
  assert.equal(w.points.find((p) => p.k === 'Scherung').v, 'stark');
  assert.equal(w.points.find((p) => p.k === 'Drehung').v, 'rechtsdrehend');
  assert.match(w.points.find((p) => p.k === 'Zugrichtung').t, /nach Nord/);
  const calm = [mk(10, 270, 8), mk(1500, 270, 15), mk(3000, 270, 18), mk(5500, 270, 22), mk(6500, 270, 24), mk(9000, 270, 30)];
  const c = windSummary(calm, kinematics(calm), 20);
  assert.equal(c.points.find((p) => p.k === 'Scherung').v, 'gering');
  assert.match(c.note, /Energie/);
});
