import test from 'node:test';
import assert from 'node:assert/strict';
import { updateHist, BIN, KEEP } from '../../public/shared/hist.js';

const MIN = 60000, T0 = Date.parse('2026-07-15T12:00:00Z');
const smp = (i, o = {}) => ({ t: T0 + i * 2 * MIN, tempC: 20 + i * 0.1, dewC: 15, humidity: 60, pressHpa: 1010, windKmh: 10, gustKmh: 20 + i, rainRateMmH: i === 7 ? 12 : 0, rainDailyMm: i * 0.1, solarWm2: 500, uvi: 4, strikeCount: i >= 10 ? (i - 9) * 3 : 0, strikeDistKm: 25, ...o });

test('48-h-Verlauf: 10-min-Abschnitte, nur abgeschlossene, Blitze je Abschnitt', () => {
  const samples = Array.from({ length: 16 }, (_, i) => smp(i)); // 12:00 … 12:30
  const now = T0 + 31 * MIN;
  const { hist, changed } = updateHist(null, samples, now);
  assert.ok(changed);
  assert.equal(hist.bins.length, 3); // 12:00, 12:10, 12:20 abgeschlossen; 12:30 noch offen
  const [a, b, c] = hist.bins;
  assert.equal(a.t, T0); assert.equal(b.rr, 12); assert.equal(a.g, 24);
  assert.equal(c.n, 3 * 5); assert.equal(c.d, 25);
  // zweiter Lauf ohne neuen Abschnitt: nichts schreiben
  assert.equal(updateHist(hist, samples, now + MIN).changed, false);
  // nach 48 h fällt alles Alte heraus
  const later = updateHist(hist, [smp(0, { t: T0 + KEEP + 20 * MIN })], T0 + KEEP + 40 * MIN);
  assert.ok(later.hist.bins.every((x) => x.t >= T0 + KEEP + 40 * MIN - KEEP));
  assert.equal(BIN, 10 * MIN);
});
