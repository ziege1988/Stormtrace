// Stormtrace – zusammenfassende Warnung in Worten (für App und Push).
import { phase, windowText, eventName } from './dwd.js';
// Baut aus allen Auswertungen (Station, Radar, Modell, DWD) einen kurzen Lagetext mit Verhaltenshinweisen.

const ADJ = { N: 'nördlich', NNO: 'nordnordöstlich', NO: 'nordöstlich', ONO: 'ostnordöstlich', O: 'östlich', OSO: 'ostsüdöstlich', SO: 'südöstlich', SSO: 'südsüdöstlich',
  S: 'südlich', SSW: 'südsüdwestlich', SW: 'südwestlich', WSW: 'westsüdwestlich', W: 'westlich', WNW: 'westnordwestlich', NW: 'nordwestlich', NNW: 'nordnordwestlich' };
const TO = { N: 'Norden', NNO: 'Nordnordost', NO: 'Nordosten', ONO: 'Ostnordost', O: 'Osten', OSO: 'Ostsüdost', SO: 'Südosten', SSO: 'Südsüdost',
  S: 'Süden', SSW: 'Südsüdwest', SW: 'Südwesten', WSW: 'Westsüdwest', W: 'Westen', WNW: 'Westnordwest', NW: 'Nordwesten', NNW: 'Nordnordwest' };
const NAMES = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const dir16 = (deg) => NAMES[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
const TITLES = ['Keine Gewitter', 'Gewitter möglich', 'Gewitter in der Region', 'Gewitterwarnung', 'Unwetterwarnung', 'Extreme Unwetterwarnung'];
const num = (v) => String(Math.round(v * 10) / 10).replace('.', ',');

function hhmm(ms, tz) {
  return new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(ms);
}
function list(a) { return a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} und ${a[a.length - 1]}`; }

// Schwüle als Gewitter-Zutat: Taupunkt = Wasserdampf in Bodennähe (Treibstoff für Gewitter)
function muggyText(st) {
  if (st?.dewC == null || (st.sampleAgeMin ?? 99) > 30) return '';
  const td = num(st.dewC);
  if (st.dewC >= 21) return `Die Luft ist drückend schwül (Taupunkt ${td} °C): sehr viel Feuchte, kräftige Gewitter mit Starkregen sind möglich.`;
  if (st.dewC >= 18) return `Die Luft ist sehr schwül (Taupunkt ${td} °C): reichlich Feuchte für kräftige Gewitter.`;
  if (st.dewC >= 16.5) return `Die Luft ist schwül (Taupunkt ${td} °C): genug Feuchte für Gewitter.`;
  if (st.dewC < 12) return `Die Luft ist eher trocken (Taupunkt ${td} °C): Gewitter bleiben dann meist schwächer.`;
  return '';
}

export function buildSummary(s, { tz = 'Europe/Berlin' } = {}) {
  const L = s.lightning, st = s.station, e = s.env, r = s.radar;
  const near = L.nearest10Km ?? L.nearestKm;
  const sc = r?.cells?.find((c) => c.storm) || (r?.stormCell ? { ...r.stormCell, motion: r.motion } : null);
  const mv = sc?.motion && !sc.motion.estimated ? sc.motion : r?.motion || null;
  const rot = sc?.rotation;
  const gust = s.gust?.expectedKmh ?? 0, hail = s.hail?.maxCm ?? 0;
  const rain = Math.max(r?.peakForecastMmH ?? 0, sc?.maxMmH ?? 0, st.rainRate ?? 0);
  const sentences = [], advice = [];

  const nowU = s.updated || Date.now();
  const coming = (s.alerts || []).filter((a) => phase(a, nowU) === 'upcoming' || a.pre);
  const comingTxt = coming.length ? `${coming[0].pre ? 'DWD-Vorabinformation' : 'Angekündigte DWD-Warnung'}: ${eventName(coming[0])}, ${windowText(coming[0], nowU, tz)}.` : '';
  if (!L.active && s.level <= 1) {
    if (!e) return { level: s.level, title: TITLES[0], text: `Derzeit keine Gewitter. Modelldaten derzeit nicht verfügbar.${comingTxt ? ' ' + comingTxt : ''}`, advice };
    if (s.level === 0) {
      const mt = e.probability >= 15 ? muggyText(st) : '';
      return { level: 0, title: TITLES[0], text: `Derzeit keine Gewitter in Sicht. Gewitterpotenzial heute ${e.potentialLabel} (${e.probability} %).${mt ? ' ' + mt : ''}${comingTxt ? ' ' + comingTxt : ''}`, advice };
    }
    const hz = [];
    if ((e.gustPotentialKmh ?? 0) >= 60) hz.push(`Böen bis ${e.gustPotentialKmh} km/h`);
    if ((e.hail?.maxCm ?? 0) >= 1) hz.push(`Hagel bis ${num(e.hail.maxCm)} cm`);
    sentences.push(`Heute sind Gewitter möglich (Wahrscheinlichkeit ${e.probability} %)${e.thunderHours?.length ? `, am ehesten ${e.thunderHours.length > 1 ? `zwischen ${e.thunderHours[0]} und ${e.thunderHours[e.thunderHours.length - 1]} Uhr` : `gegen ${e.thunderHours[0]} Uhr`}` : ''}.`);
    if (e.organisation && e.organisation !== 'keine') sentences.push(`Erwartete Form: ${e.organisation}.`);
    const mt = muggyText(st); if (mt) sentences.push(mt);
    if (hz.length) sentences.push(`Mögliche Begleiterscheinungen: ${list(hz)}.`);
    if (comingTxt) sentences.push(comingTxt);
    return { level: 1, title: TITLES[1], text: sentences.join(' '), advice };
  }

  // 1) Wo ist das Gewitter, wohin zieht es?
  const strength = s.score >= 70 || hail >= 3 || gust >= 90 ? 'Ein schweres Gewitter' : s.score >= 40 || hail >= 2 || gust >= 70 ? 'Ein kräftiges Gewitter' : 'Ein Gewitter';
  const rotTxt = rot?.level >= 2 ? ` mit Rotationsverdacht (${rot.label})` : '';
  const where = sc && L.active && Math.abs((sc.edgeKm ?? sc.distKm) - near) <= 10 ? `${sc.edgeKm ?? sc.distKm} km ${ADJ[dir16(sc.bearing)]}` : near != null ? `etwa ${near} km` : null;
  let s1 = `${strength}${rotTxt} befindet sich ${where ? `${where} von dir` : 'in der Region'}`;
  if (mv && mv.speedKmh >= 5) s1 += ` und zieht mit ${mv.speedKmh} km/h nach ${TO[dir16(mv.dirToDeg)]}`;
  sentences.push(s1 + '.');

  // 2) Ankunft
  if (s.eta && s.eta.minutes <= 180) sentences.push(s.eta.minutes <= 2 ? 'Es ist jetzt bei dir.' : `Es erreicht dich voraussichtlich gegen ${hhmm(s.eta.at, tz)} Uhr (in ${s.eta.lo != null && s.eta.hi - s.eta.lo >= 3 ? `${s.eta.lo}–${s.eta.hi}` : s.eta.minutes} min).`);
  else if (mv?.missKm != null && mv.missKm > 6 && (mv.closingKmh ?? 0) > 0) sentences.push(`Nach der Zugbahn zieht es voraussichtlich in etwa ${mv.missKm} km Abstand an dir vorbei.`);
  else if (L.approach.state === 'zieht ab') sentences.push('Es entfernt sich von dir.');

  // 3) Begleiterscheinungen
  const hz = [];
  if (gust >= 100) hz.push(`orkanartige Böen bis ${gust} km/h`); else if (gust >= 75) hz.push(`schwere Sturmböen bis ${gust} km/h`); else if (gust >= 60) hz.push(`Sturmböen bis ${gust} km/h`); else if (gust >= 45) hz.push(`stürmische Böen bis ${gust} km/h`);
  if (hail >= 1) hz.push(`Hagel bis ${num(hail)} cm`);
  if (rain >= 25) hz.push(`Starkregen bis ${Math.round(rain)} l/m² pro Stunde`);
  if (hz.length) sentences.push(`Dabei ${hz.length > 1 ? 'sind' : 'ist'} ${list(hz)} möglich.`);

  // 4) Blitze
  if (L.active) sentences.push(`Blitzrate ${num(L.ratePerMin)} pro Minute, ${L.jump ? 'sprunghaft steigend – die Zelle verstärkt sich' : L.trend}.`);

  // 5) Gemessen an der Station
  if (st.outflow) sentences.push(`Die Böenfront hat deine Station erreicht (Druck +${num(st.pressJump)} hPa, Temperatur −${num(st.tempDrop)} °C).`);
  else if ((st.gustMax10 ?? 0) >= 60) sentences.push(`Deine Station hat bereits ${st.gustMax10} km/h gemessen.`);
  if ((st.rain1h ?? 0) >= 15) sentences.push(`In der letzten Stunde sind bei dir ${num(st.rain1h)} l/m² gefallen.`);
  else if (st.raining && L.active) sentences.push('Bei dir regnet es bereits.');
  if (st.solarDrop && L.active) sentences.push('Die Sonne bricht gerade ein: Der Gewitterschirm schiebt sich heran.');

  // 6) Amtlich
  const now = s.updated || Date.now();
  const cur = (s.alerts || []).find((a) => phase(a, now) === 'active' && !a.pre);
  if (cur) sentences.push(`Amtlich: DWD-Warnung „${eventName(cur)}“, ${windowText(cur, now, tz)}.`);
  else if (comingTxt) sentences.push(comingTxt);

  // Verhaltenshinweise
  if (near != null && near <= 15) advice.push('Aufenthalt im Freien beenden und Schutz in einem Gebäude suchen');
  if (gust >= 60) advice.push('Gartenmöbel, Trampolin und lose Gegenstände sichern');
  if (hail >= 2) advice.push('Auto in Garage oder unter ein Dach stellen');
  if (rain >= 30) advice.push('Keller, Lichtschächte und Abflüsse im Blick behalten');
  if (s.level >= 4) advice.push('Fenster und Türen schließen, Abstand zu Fenstern halten');
  if (gust >= 90 || rot?.level >= 3) advice.push('Bäume, Gerüste und Freileitungen meiden');

  return { level: s.level, title: TITLES[s.level] || TITLES[2], text: sentences.join(' '), advice: advice.slice(0, 4) };
}
