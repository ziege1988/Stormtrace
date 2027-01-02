import test from 'node:test';
import assert from 'node:assert/strict';
import { phaseGrid, buildPhase, phaseAtTime, twAt, stationBias, twCorrected, phaseOf, phaseRelevant } from '../../public/shared/phase.js';

const H = 3600e3, T0 = Date.parse('2027-01-10T12:00:00Z');
const home = { lat: 50.3, lon: 9.9 };
const g = phaseGrid(home.lat, home.lon);
// Open-Meteo-Antwort je Ort: Norden -3 °C, Süden +4 °C, gesättigt
const om = g.pts.map((p, j) => {
  const t = -3 + (Math.floor(j / g.n) / (g.n - 1)) * 7;
  return { hourly: { time: [0, 1, 2].map((k) => (T0 + k * H) / 1000), temperature_2m: [t, t, t], dew_point_2m: [t, t, t], surface_pressure: [980, 980, 980] } };
});

test('Niederschlagsart: Raster, Interpolation, Einteilung', () => {
  assert.equal(g.pts.length, 81);
  const ph = buildPhase(om, g, T0);
  assert.ok(ph && phaseRelevant(ph));
  const v = phaseAtTime(ph, T0 + 30 * 60000);
  const north = twAt(ph, v, home.lat + 0.9, home.lon), south = twAt(ph, v, home.lat - 0.9, home.lon), mid = twAt(ph, v, home.lat, home.lon);
  assert.equal(phaseOf(north), 2); assert.equal(phaseOf(south), 0);
  assert.ok(Math.abs(mid - 0.5) < 0.3, `Mitte ${mid}`);
  assert.equal(phaseOf(1.0), 1);
});

test('Stationskorrektur wirkt am Haus voll und klingt mit der Entfernung ab', () => {
  const ph = buildPhase(om, g, T0), v = phaseAtTime(ph, T0);
  const b = stationBias(ph, { tempC: -2, dewC: -3, pAbsHpa: 975 }, home, T0); // Station deutlich kälter als Modell
  assert.ok(b.bias < -2);
  const atHome = twCorrected(ph, v, home.lat, home.lon, home, b);
  assert.equal(phaseOf(atHome), 2); // am Haus: Schnee (Modell allein: Schneeregen/Grenze)
  const far = twCorrected(ph, v, home.lat - 0.9, home.lon, home, b), farRaw = twAt(ph, v, home.lat - 0.9, home.lon);
  assert.ok(Math.abs(far - farRaw) < Math.abs(b.bias) * 0.1); // 100 km weg kaum Einfluss
  assert.equal(phaseRelevant(buildPhase(om.map((o) => ({ hourly: { ...o.hourly, temperature_2m: [15, 15, 15], dew_point_2m: [10, 10, 10] } })), g, T0)), false);
});
