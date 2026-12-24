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

test('Regensumme im Archiv stimmt auch über Mitternacht', async () => {
  const { updateEvent } = await import('../../public/shared/archive.js');
  const L = { active: true, events: [], ratePerMin: 1, strikes10: 5, nearestKm: 10, nearest10Km: 10, approach: {} };
  const mk = (daily) => ({ lightning: L, station: { rainDaily: daily, rainEvent: null }, level: 3, score: 50, hail: { maxCm: 0, hints: [] }, alerts: [] });
  let ev = null;
  // 23:50 → 4 mm, 23:58 → 9 mm, 0:00 Reset → 0, 0:10 → 6 mm  ⇒ 5 + 0 + 6 = 11 mm
  for (const [i, d] of [[0, 4], [1, 9], [2, 0], [3, 6]]) ev = updateEvent(ev, mk(d), T0 + i * 4 * MIN).ev;
  assert.equal(ev.rainAcc, 11);
});

test('Schwüle im Warntext', async () => {
  const { buildSummary } = await import('../../public/shared/summary.js');
  const base = { level: 1, lightning: { active: false }, env: { probability: 45, potentialLabel: 'hoch', organisation: 'Multizellen / Linien' }, alerts: [] };
  assert.match(buildSummary({ ...base, station: { dewC: 19.2, sampleAgeMin: 1 } }).text, /sehr schwül \(Taupunkt 19,2 °C\)/);
  assert.match(buildSummary({ ...base, station: { dewC: 10, sampleAgeMin: 1 } }).text, /eher trocken/);
  assert.doesNotMatch(buildSummary({ ...base, level: 0, env: { ...base.env, probability: 5 }, station: { dewC: 19, sampleAgeMin: 1 } }).text, /schwül/);
});
