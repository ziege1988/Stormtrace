import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../../public/shared/analysis.js';
import { decide } from '../src/notify.js';
import { windowText, recommendations, phase } from '../../public/shared/dwd.js';

const MIN = 60000, H = 60 * MIN;
const NOW = Date.parse('2026-07-15T08:00:00Z'); // 10:00 MESZ
const iso = (ms) => new Date(ms).toISOString();
const quiet = (alerts, now = NOW) => analyze({ samples: [], env: null, alerts, now });

const pre = { id: 'v1', event: 'VORABINFORMATION UNWETTER VOR SCHWEREM GEWITTER', severity: 'severe', urgency: 'future', description: 'Schwere Gewitter möglich.', onset: iso(NOW + 6 * H), expires: iso(NOW + 12 * H) };
const later = { id: 'w1', event: 'SCHWERES GEWITTER', severity: 'severe', urgency: 'immediate', description: 'Gewitter mit Sturmböen bis 100 km/h.',
  instruction: 'Hinweis auf: Sturmböen, Hagel. \nHandlungsempfehlungen: \nGegenstände sichern. Schutz in Gebäuden suchen.', onset: iso(NOW + 3 * H), expires: iso(NOW + 6 * H) };

test('DWD: Zeitraum in Worten', () => {
  assert.equal(windowText(later, NOW), 'heute 13:00 – 16:00 Uhr');
  assert.equal(windowText({ onset: iso(NOW + 20 * H), expires: iso(NOW + 26 * H) }, NOW), 'morgen 06:00 – 12:00 Uhr');
  assert.deepEqual(recommendations(later), ['Gegenstände sichern.', 'Schutz in Gebäuden suchen.']);
  assert.equal(phase(later, NOW), 'upcoming');
});

test('DWD: künftige Warnung hebt die Stufe nicht, wird aber gemeldet', () => {
  const s = quiet([pre, later]);
  assert.ok(s.level <= 1, `Stufe ${s.level}`);
  const r = decide(s, {}, NOW, { quietHours: '' });
  const d = r.messages.filter((m) => m.kind === 'dwd');
  assert.equal(d.length, 2);
  assert.match(d.find((m) => m.tag === 'dwd-v1').title, /Vorabinformation/);
  const w = d.find((m) => m.tag === 'dwd-w1');
  assert.match(w.title, /ab 13:00/); assert.match(w.message, /heute 13:00 – 16:00 Uhr \(beginnt in 3 h\)/); assert.match(w.message, /→ Gegenstände sichern/);
  assert.match(s.summary.text, /DWD/);

  // keine Wiederholung, dann Erinnerung ~45 min vorher, nur einmal
  const r2 = decide(s, r.state, NOW + 1 * H, { quietHours: '' });
  assert.equal(r2.messages.filter((m) => m.kind === 'dwd').length, 0);
  const r3 = decide(quiet([pre, later], NOW + 2.4 * H), r2.state, NOW + 2.4 * H, { quietHours: '' });
  const rem = r3.messages.filter((m) => m.kind === 'dwd');
  assert.equal(rem.length, 1); assert.match(rem[0].title, /^⏰ In 36 min/);
  const r4 = decide(quiet([pre, later], NOW + 2.6 * H), r3.state, NOW + 2.6 * H, { quietHours: '' });
  assert.equal(r4.messages.filter((m) => m.kind === 'dwd').length, 0);
});

test('DWD: gültige Unwetterwarnung hebt die Stufe', () => {
  const s = quiet([{ ...later, onset: iso(NOW - H) }]);
  assert.equal(s.level, 4);
  assert.match(decide(s, {}, NOW, { quietHours: '' }).messages.find((m) => m.kind === 'dwd').title, /^⚠️ DWD-Warnung: Schweres Gewitter/);
});

test('DWD: Filter nur Gewitter, Sturm, Hagel, Starkregen', async () => {
  const { isStormAlert } = await import('../../public/shared/dwd.js');
  const ok = ['GEWITTER', 'STARKES GEWITTER', 'STURMBÖEN', 'ORKANARTIGE BÖEN', 'UNWETTER VOR HEFTIGEM STARKREGEN', 'VORABINFORMATION UNWETTER VOR SCHWEREM GEWITTER', 'HAGEL'];
  const no = ['FROST', 'GLÄTTE', 'NEBEL', 'STARKE HITZE', 'LEICHTER SCHNEEFALL', 'DAUERREGEN', 'UV-INDEX'];
  for (const e of ok) assert.ok(isStormAlert({ event: e }), e);
  for (const e of no) assert.ok(!isStormAlert({ event: e }), e);
});
