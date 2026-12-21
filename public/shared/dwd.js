// Stormtrace – Hilfen für amtliche DWD-Warnungen (Bright Sky /alerts): Phase, Gültigkeitszeitraum, Texte.

const MIN = 60000;
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function parts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(ms).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, dm: `${p.day}.${p.month}.`, wd: WD[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)] };
}
function dayWord(ms, now, tz) {
  const d = parts(ms, tz).day;
  if (d === parts(now, tz).day) return 'heute';
  if (d === parts(now + 864e5, tz).day) return 'morgen';
  if (d === parts(now + 2 * 864e5, tz).day) return 'übermorgen';
  const p = parts(ms, tz); return `${p.wd} ${p.dm}`;
}
export function relMin(min) {
  const t = Math.max(1, Math.round(min));
  if (t < 60) return `${t} min`;
  const h = Math.floor(t / 60), m = t % 60;
  return m && h < 6 ? `${h} h ${m} min` : `${Math.round(min / 60)} h`;
}

// Vorabinformation = DWD kündigt ein mögliches Unwetter Stunden bis Tage vorher an (urgency "future").
export const isPreInfo = (a) => a.urgency === 'future' || /VORABINFORMATION/i.test(a.event || '') || /VORABINFORMATION/i.test(a.headline || '');
export const onsetMs = (a) => (a.onset ? Date.parse(a.onset) : a.effective ? Date.parse(a.effective) : null);
export const expiresMs = (a) => (a.expires ? Date.parse(a.expires) : null);
export function phase(a, now) {
  const on = onsetMs(a), ex = expiresMs(a);
  if (ex != null && ex <= now) return 'expired';
  return on != null && on > now ? 'upcoming' : 'active';
}

// „heute 14:00 – 22:00 Uhr“, „morgen 13:00 – Mi 23.12. 02:00 Uhr“
export function windowText(a, now, tz = 'Europe/Berlin') {
  const on = onsetMs(a), ex = expiresMs(a);
  if (on == null && ex == null) return '';
  if (on == null) return `bis ${dayWord(ex, now, tz)} ${parts(ex, tz).hm} Uhr`;
  const a1 = `${dayWord(on, now, tz)} ${parts(on, tz).hm}`;
  if (ex == null) return `ab ${a1} Uhr`;
  const same = parts(on, tz).day === parts(ex, tz).day;
  return `${a1} – ${same ? '' : `${dayWord(ex, now, tz)} `}${parts(ex, tz).hm} Uhr`;
}
export function timingText(a, now, tz) {
  const ph = phase(a, now), on = onsetMs(a), ex = expiresMs(a);
  const w = windowText(a, now, tz);
  if (ph === 'upcoming') return `${w} (beginnt in ${relMin((on - now) / MIN)})`;
  return ex ? `${w} (gilt noch ${relMin((ex - now) / MIN)})` : w;
}
// „Handlungsempfehlungen: …“ aus dem DWD-Hinweistext herauslösen
export function recommendations(a) {
  const t = a.instruction || '';
  const m = /Handlungsempfehlungen:\s*([\s\S]*)/i.exec(t);
  const body = (m ? m[1] : '').split(/\n|(?<=\.)\s+/).map((x) => x.trim().replace(/^[-•]\s*/, '')).filter(Boolean);
  return body.slice(0, 3);
}
export function hazards(a) {
  const m = /Hinweis auf:\s*([^\n]*)/i.exec(a.instruction || '');
  return m ? m[1].trim().replace(/\.$/, '') : '';
}
const SMALL = new Set(['vor', 'mit', 'und', 'oder', 'von', 'im', 'in', 'an', 'auf', 'bis', 'zu', 'der', 'die', 'das', 'dem', 'den']);
// DWD liefert GROSSBUCHSTABEN: „UNWETTER VOR SCHWEREM GEWITTER“ → „Unwetter vor schwerem Gewitter“
const cap = (s) => {
  const w = (s || '').toLowerCase().split(' ');
  return w.map((x, i) => (i && SMALL.has(x)) || (i && SMALL.has(w[i - 1]) && i < w.length - 1 && /(em|en|er|es)$/.test(x)) ? x : x.replace(/(^|-)\S/g, (u) => u.toUpperCase())).join(' ');
};
export const eventName = (a) => cap((a.event || '').replace(/^VORABINFORMATION\s*/i, ''));
export function startText(a, now, tz = 'Europe/Berlin') {
  const on = onsetMs(a); if (on == null) return '';
  const w = dayWord(on, now, tz); return `${w === 'heute' ? '' : `${w} `}${parts(on, tz).hm}`;
}

// Nur Gewitter, Sturm/Böen/Orkan, Hagel und Starkregen (keine Frost-, Glätte-, Nebel-, Hitze- oder Schneewarnungen).
export const STORM_EVENT = /GEWITTER|STURM|BÖEN|BOEEN|ORKAN|HAGEL|STARKREGEN|TORNADO/i;
export const isStormAlert = (a) => STORM_EVENT.test(`${a.event || ''} ${a.headline || ''}`);
