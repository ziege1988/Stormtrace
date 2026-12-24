import test from 'node:test';
import assert from 'node:assert/strict';
import { combineEta, calibrate, theilSen } from '../../public/shared/eta.js';
import { newEvent, forecastCheck } from '../../public/shared/archive.js';

const MIN = 60000, NOW = Date.parse('2026-07-15T16:00:00Z');

test('ETA: gewichtete Kombination mit Spanne', () => {
  const e = combineEta([{ key: 'nowcast', min: 20 }, { key: 'track', min: 24 }, { key: 'strikes', min: 40, conf: 'gering' }], NOW);
  assert.ok(e.minutes >= 21 && e.minutes <= 26, `kombiniert ${e.minutes}`); // unsichere Blitzschätzung zählt wenig
  assert.ok(e.lo < e.minutes && e.hi > e.minutes);
  assert.equal(e.all.length, 3); assert.equal(e.learned, false);
  const one = combineEta([{ key: 'strikes', min: 30, conf: 'gering' }], NOW);
  assert.ok(one.hi - one.lo > 20 && one.confidence === 'gering');
});

test('Selbstkalibrierung: systematisch zu frühe Prognose wird korrigiert, erst ab 3 Gewittern', () => {
  const ev = (k, err) => ({ forecastCheck: { errMin: err, bySrc: { [k]: err } } });
  const c2 = calibrate([ev('track', 8), ev('track', 10)]);
  assert.equal(combineEta([{ key: 'track', min: 20 }], NOW, c2).minutes, 20);
  const c = calibrate([ev('track', 8), ev('track', 10), ev('track', 9), ev('track', 30), ev('nowcast', -2)]);
  assert.equal(c.sources.track.bias, 10); // Median aus 8, 9, 10, 30 = 9,5 – der Ausreißer 30 zählt kaum
  const e = combineEta([{ key: 'track', min: 20 }], NOW, c);
  assert.ok(e.learned && e.minutes > 23 && e.minutes < 27, `korrigiert ${e.minutes}`);
});

test('Theil-Sen: einzelner Ausreißer verzerrt die Annäherung nicht', () => {
  const pts = [-20, -16, -12, -8, -4, 0].map((x) => ({ x, y: 10 - x * 0.5 })); // 30 km/h Annäherung (vor 20 min 20 km, jetzt 10 km)
  pts[3].y = 5; // ein kräftiger Blitz, den der Sensor viel zu nah schätzt
  const t = theilSen(pts);
  assert.ok(Math.abs(-t.slope * 60 - 30) < 3, `Geschwindigkeit ${-t.slope * 60}`);
});

test('Prognose-Check speichert Fehler je Quelle (Lerngrundlage)', () => {
  const e = { ...newEvent(NOW), arrivalAt: NOW + 37 * MIN, arrivalBy: 'Regenbeginn',
    forecasts: [{ t: NOW, at: NOW + 30 * MIN, lo: 25, hi: 36, raw: [{ k: 'track', at: NOW + 28 * MIN }, { k: 'strikes', at: NOW + 40 * MIN }] }] };
  const c = forecastCheck(e);
  assert.deepEqual(c.bySrc, { track: 9, strikes: -3 });
  assert.equal(c.inRange, false);
});
