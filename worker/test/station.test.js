import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, muggy, heatStress } from '../../public/shared/analysis.js';
import { localParcel } from '../../public/shared/parcel.js';
import { decide } from '../src/notify.js';

const MIN = 60000, NOW = Date.parse('2026-07-15T14:00:00Z');
const base = { tempC: 28, dewC: 18, humidity: 55, pressHpa: 1012, windKmh: 5, gustKmh: 10, strikeCount: 0, strikeDistKm: null };
const series = (f) => Array.from({ length: 21 }, (_, i) => ({ ...base, t: NOW - (20 - i) * 2 * MIN, ...f(i) }));

test('Gewitterenergie aus Stationswerten', () => {
  const lv = [{ p: 925, z: 450, t: 26 }, { p: 850, z: 1150, t: 20 }, { p: 700, z: 2800, t: 8 }, { p: 600, z: 4000, t: -1 }, { p: 500, z: 5500, t: -10 }, { p: 400, z: 7100, t: -22 }, { p: 300, z: 9100, t: -38 }];
  const hot = localParcel({ tempC: 30, dewC: 20, pressHpa: 1012 }, lv, 373), dry = localParcel({ tempC: 30, dewC: 8, pressHpa: 1012 }, lv, 373);
  assert.ok(hot.cape > 2000 && hot.cape < 4000, `CAPE ${hot.cape}`);
  assert.ok(hot.li < -5); assert.equal(hot.lcl, 1250);
  assert.ok(dry.cape < hot.cape / 4, 'trockene Luft = viel weniger Energie');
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
