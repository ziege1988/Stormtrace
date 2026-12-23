import test from 'node:test';
import assert from 'node:assert/strict';
import { newEvent, forecastCheck, forecastStats } from '../../public/shared/archive.js';

const MIN = 60000, T0 = Date.parse('2026-07-15T16:00:00Z');
const ev = (forecasts, arrivalAt, arrivalBy = 'Regenbeginn') => ({ ...newEvent(T0), forecasts, arrivalAt, arrivalBy });

test('Prognose-Check: Treffer, später, ohne Vorwarnung, vorbeigezogen', () => {
  // Um 16:00 sagt die App 16:30 voraus, um 16:10 dann 16:35; Ankunft 16:37
  const a = forecastCheck(ev([{ t: T0, at: T0 + 30 * MIN, src: 'Radar' }, { t: T0 + 10 * MIN, at: T0 + 35 * MIN, src: 'Radar' }], T0 + 37 * MIN));
  assert.equal(a.result, 'Treffer'); assert.equal(a.errMin, 7); assert.equal(a.leadMin, 37);
  const b = forecastCheck(ev([{ t: T0, at: T0 + 20 * MIN, src: 'Blitz' }], T0 + 45 * MIN));
  assert.equal(b.result, 'später'); assert.equal(b.errMin, 25);
  assert.equal(forecastCheck(ev([], T0 + 5 * MIN)).result, 'ohne Vorwarnung');
  assert.equal(forecastCheck(ev([{ t: T0, at: T0 + 30 * MIN, src: 'Radar' }], null)).result, 'vorbeigezogen');
  assert.equal(forecastCheck(ev([], null)), null);
  const st = forecastStats([{ forecastCheck: a }, { forecastCheck: b }, { forecastCheck: null }]);
  assert.deepEqual([st.n, st.hits, st.mae, st.bias], [2, 1, 16, 16]);
});
