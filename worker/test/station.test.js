import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, muggy, heatStress } from '../../public/shared/analysis.js';
import { localParcel, thermo, buildSounding, corfidi, rainPotential, wetBulb } from '../../public/shared/parcel.js';
import { decide } from '../src/notify.js';

const MIN = 60000, NOW = Date.parse('2026-07-15T14:00:00Z');
const base = { tempC: 28, dewC: 18, humidity: 55, pressHpa: 1012, windKmh: 5, gustKmh: 10, strikeCount: 0, strikeDistKm: null };
const series = (f) => Array.from({ length: 21 }, (_, i) => ({ ...base, t: NOW - (20 - i) * 2 * MIN, ...f(i) }));

test('Gewitterenergie aus Stationswerten', () => {
  const lv = [{ p: 950, z: 200, t: 27.5, rh: 55 }, { p: 925, z: 430, t: 25, rh: 58 }, { p: 900, z: 660, t: 22.8, rh: 60 }, { p: 850, z: 1130, t: 18.5, rh: 62 }, { p: 800, z: 1620, t: 14.5, rh: 55 }, { p: 700, z: 2710, t: 6, rh: 45 }, { p: 600, z: 3960, t: -2.5, rh: 40 }, { p: 500, z: 5400, t: -12, rh: 35 }, { p: 400, z: 7100, t: -24.5, rh: 30 }, { p: 300, z: 9200, t: -40, rh: 30 }];
  const hot = localParcel({ tempC: 30, dewC: 19, pAbsHpa: 968 }, lv), dry = localParcel({ tempC: 30, dewC: 8, pAbsHpa: 968 }, lv);
  assert.ok(hot.cape > 2000 && hot.cape < 4500, `CAPE ${hot.cape}`);
  assert.ok(hot.ml.cape < hot.cape, 'durchmischte Schicht realistischer als Bodenpaket');
  assert.ok(hot.li < -5); assert.ok(Math.abs(hot.lcl - 1375) < 150, `LCL ${hot.lcl}`);
  assert.ok(dry.cape < hot.cape / 3, 'trockene Luft = viel weniger Energie');
});

test('Nächtliches abgehobenes Gewitter: Boden 0, MU-CAPE erkennt es', () => {
  const N = [{ p: 950, z: 180, t: 18, rh: 85 }, { p: 925, z: 410, t: 19, rh: 85 }, { p: 900, z: 650, t: 19, rh: 88 }, { p: 850, z: 1130, t: 17, rh: 90 }, { p: 800, z: 1620, t: 13.5, rh: 80 }, { p: 700, z: 2710, t: 5, rh: 60 }, { p: 600, z: 3960, t: -3.5, rh: 45 }, { p: 500, z: 5400, t: -13.5, rh: 40 }, { p: 400, z: 7100, t: -26, rh: 35 }, { p: 300, z: 9200, t: -42, rh: 30 }];
  const T = thermo(buildSounding({ p: 968, t: 14, td: 12 }, N));
  assert.equal(T.sb.cape, 0);
  assert.ok(T.mu.cape > 1000 && T.mu.elevated);
  assert.ok(T.dcape > 300 && T.wbz > 2000 && T.wbz < 3500);
});

test('Corfidi und Starkregen-Potenzial', () => {
  const c = corfidi({ u: 4, v: 1 }, { u: 3.5, v: 1.5 }); // Mittelwind ≈ Strahlstrom: Rückwärtsbildung
  assert.ok(c.upKmh < 5);
  assert.equal(rainPotential({ pwat: 38, slowKmh: c.upKmh, cape: 1200 }).label, 'sehr hoch');
  assert.equal(rainPotential({ pwat: 18, slowKmh: 40, cape: 1200 }).label, 'gering');
  assert.ok(Math.abs(wetBulb(30, 19, 968) - 22.1) < 0.5);
});

test('Schwüle und Hitzebelastung', () => {
  assert.equal(muggy(12).label, 'angenehm'); assert.equal(muggy(17).label, 'schwül'); assert.equal(muggy(22).label, 'drückend schwül');
  assert.equal(heatStress(20).label, 'gering'); assert.equal(heatStress(29).label, 'sehr hoch');
});

test('Starkregen-Push nach DWD-Schwellen, nur einmal je Stufe', () => {
  const s = analyze({ samples: series((i) => ({ rain1hMm: i > 18 ? 27 : 2, rainRateMmH: 40, raining: true })), now: NOW });
  assert.ok(s.level >= 4 && s.reasons.some((r) => /Heftiger Starkregen/.test(r)));
  const a = decide(s, {}, NOW, { quietHours: '' });
  assert.equal(a.messages.filter((m) => m.kind === 'rain').length, 1);
  assert.match(a.messages.find((m) => m.kind === 'rain').title, /27 l\/m²/);
  assert.equal(decide(s, a.state, NOW + 2 * MIN).messages.filter((m) => m.kind === 'rain').length, 0);
});

test('Sonneneinbruch bei Gewitter in der Nähe', () => {
  const samples = series((i) => ({ solarWm2: i >= 19 ? 180 : 720, strikeCount: i >= 15 ? (i - 14) * 3 : 0, strikeDistKm: 18 }));
  const s = analyze({ samples, now: NOW });
  assert.equal(s.station.solarDrop.pct, 75);
  assert.ok(s.reasons.some((r) => r.startsWith('Sonne bricht ein')));
  assert.ok(decide(s, {}, NOW, { quietHours: '' }).messages.some((m) => m.kind === 'anvil'));
  // ohne Gewitter: kein Hinweis (z. B. normale Wolke)
  const calm = analyze({ samples: series((i) => ({ solarWm2: i >= 19 ? 180 : 720 })), now: NOW });
  assert.ok(!calm.reasons.some((r) => r.startsWith('Sonne bricht ein')));
});
