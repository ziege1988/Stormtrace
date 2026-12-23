// Stormtrace – Höhenwinde in Worten: was das Profil für Gewitter bedeutet.
import { compassDe } from './env.js';

const DIR_FROM = { N: 'Nord', NNO: 'Nordnordost', NO: 'Nordost', ONO: 'Ostnordost', O: 'Ost', OSO: 'Ostsüdost', SO: 'Südost', SSO: 'Südsüdost',
  S: 'Süd', SSW: 'Südsüdwest', SW: 'Südwest', WSW: 'Westsüdwest', W: 'West', WNW: 'Westnordwest', NW: 'Nordwest', NNW: 'Nordnordwest' };
const TO = { N: 'Norden', NNO: 'Nordnordost', NO: 'Nordosten', ONO: 'Ostnordost', O: 'Osten', OSO: 'Ostsüdost', SO: 'Südosten', SSO: 'Südsüdost',
  S: 'Süden', SSW: 'Südsüdwest', SW: 'Südwesten', WSW: 'Westsüdwest', W: 'Westen', WNW: 'Westnordwest', NW: 'Nordwesten', NNW: 'Nordnordwest' };
const kmh = (ms) => Math.round(ms * 3.6);
const from = (deg) => DIR_FROM[compassDe(deg)] || compassDe(deg);
const nearest = (levels, z) => levels.reduce((b, l) => (Math.abs(l.z - z) < Math.abs(b.z - z) ? l : b), levels[0]);
// Drehung der Windrichtung zwischen zwei Schichten, + = im Uhrzeigersinn (rechtsdrehend)
const turn = (a, b) => ((b - a + 540) % 360) - 180;

// levels: [{z, dir, spd(m/s)}] aufsteigend · k: kinematics() · capeMax: J/kg (optional)
export function windSummary(levels, k, capeMax = null) {
  if (!levels?.length) return null;
  const ground = levels[0], mid = nearest(levels, 1500), upper = nearest(levels, 5500);
  const jet = levels.reduce((b, l) => (l.spd > b.spd ? l : b), levels[0]);
  const desc = (l) => (kmh(l.spd) < 5 ? 'fast windstill' : `${from(l.dir)} ${kmh(l.spd)} km/h`);
  const lead = `Am Boden ${desc(ground)}, in ${fmtKm(mid.z)} ${desc(mid)}, in ${fmtKm(upper.z)} ${desc(upper)}.`;
  const points = [];

  // 1) Scherung = Unterschied zwischen Boden- und Höhenwind → wie organisiert Gewitter werden können
  const s = k?.shear06;
  if (s != null) {
    const kt = Math.round(s * 1.944);
    if (s >= 20) points.push({ k: 'Scherung', v: 'stark', t: `Der Wind ändert sich mit der Höhe sehr stark (${kt} kn bis 6 km). Gewitter können sich zu langlebigen, organisierten Zellen bis hin zu Superzellen entwickeln.`, lvl: 3 });
    else if (s >= 12) points.push({ k: 'Scherung', v: 'mäßig', t: `Der Wind ändert sich mit der Höhe deutlich (${kt} kn bis 6 km). Gewitter können sich in Gruppen oder Linien organisieren und länger leben.`, lvl: 2 });
    else points.push({ k: 'Scherung', v: 'gering', t: `Der Wind ändert sich mit der Höhe kaum (${kt} kn bis 6 km). Gewitter wären eher kurzlebige Einzelzellen.`, lvl: 1 });
  }
  // 2) Drehung → Rotation
  const w3 = nearest(levels, 3000), tr = turn(ground.dir, w3.dir), srh = k?.srh03;
  if (kmh(ground.spd) >= 5 && Math.abs(tr) >= 30) {
    const rechts = tr > 0;
    const rot = srh != null && srh >= 250 ? 'Das ist ein Umfeld, in dem Gewitter rotieren können (Superzellen, selten Tornados).' : srh != null && srh >= 150 ? 'Das kann Gewittern eine Drehung (Rotation) geben.' : rechts ? 'Für Rotation reicht es aber nicht.' : '';
    points.push({ k: 'Drehung', v: rechts ? 'rechtsdrehend' : 'linksdrehend', t: `Der Wind dreht bis 3 km Höhe um ${Math.abs(Math.round(tr))}° ${rechts ? 'im Uhrzeigersinn' : 'gegen den Uhrzeigersinn'}. ${rot}`.trim(), lvl: srh >= 250 ? 3 : srh >= 150 ? 2 : 1 });
  } else points.push({ k: 'Drehung', v: 'kaum', t: 'Die Windrichtung bleibt mit der Höhe fast gleich. Kein Hinweis auf rotierende Gewitter.', lvl: 1 });
  // 3) Zugrichtung
  const mw = k?.meanWind, rm = k?.bunkersRM;
  if (mw) {
    let t = `Gewitter würden nach ${TO[mw.toName] || mw.toName} ziehen, etwa ${mw.speedKmh} km/h.`;
    if (rm && (s ?? 0) >= 15 && Math.abs(turn(mw.dirToDeg, rm.dirToDeg)) >= 15) t += ` Kräftige rotierende Zellen scheren oft nach rechts aus: Richtung ${TO[rm.toName] || rm.toName}, ${rm.speedKmh} km/h.`;
    points.push({ k: 'Zugrichtung', v: `→ ${mw.toName} ${mw.speedKmh} km/h`, t, lvl: 0 });
  }
  // 4) Jetstream
  if (kmh(jet.spd) >= 150) points.push({ k: 'Jetstream', v: `${kmh(jet.spd)} km/h`, t: `Starkwindband in ${fmtKm(jet.z)} Höhe mit ${kmh(jet.spd)} km/h. Verstärkt die Scherung und kann Gewitter länger am Leben halten.`, lvl: 2 });

  let note = '';
  if (capeMax != null && capeMax < 100) note = 'Derzeit fehlt die Energie (CAPE) für Gewitter. Die Höhenwinde zeigen nur, wie sich Gewitter verhalten würden.';
  return { lead, points, note };
}
function fmtKm(z) { return z >= 1000 ? `${String(Math.round(z / 100) / 10).replace('.', ',')} km` : `${Math.round(z / 10) * 10} m`; }
