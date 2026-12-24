// Benachrichtigungslogik (rein, testbar) + Versand über ntfy (kostenlos, iOS/Android/Mac).

import { phase, isPreInfo, timingText, windowText, recommendations, hazards, eventName, onsetMs, relMin, startText } from '../../public/shared/dwd.js';

const MIN = 60000;
export const LEVEL_TO_PRIORITY = [1, 2, 3, 4, 5, 5];
const SEV_PRIO = { minor: 3, moderate: 4, severe: 5, extreme: 5 };

export function fmtTime(ms, tz = 'Europe/Berlin') {
  return new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(ms);
}
function localHour(ms, tz) {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).formatToParts(ms);
  return Number(parts.find((p) => p.type === 'hour').value);
}
function localDay(ms, tz) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(ms);
}
function inQuietHours(ms, spec, tz) {
  if (!spec) return false; const m = /^(\d{1,2})-(\d{1,2})$/.exec(spec); if (!m) return false;
  const h = localHour(ms, tz), a = +m[1], b = +m[2];
  return a <= b ? h >= a && h < b : h >= a || h < b;
}

export function stormDetails(s, tz) {
  if (s.summary?.text && s.level >= 2) return s.summary.text + (s.summary.advice?.length ? `\n→ ${s.summary.advice.slice(0, 2).join('\n→ ')}` : '');
  const L = s.lightning, lines = [];
  if (L.active) {
    let l = `⚡ Blitze: nächster ${L.nearest10Km ?? L.nearestKm} km, ${L.strikes10} in 10 min (${L.trend})`;
    if (L.approach.state !== 'unbekannt' && L.approach.state !== 'zu wenig Daten') l += `, ${L.approach.state}${L.approach.speedKmh ? ` (${Math.abs(L.approach.speedKmh)} km/h)` : ''}`;
    lines.push(l);
  }
  if (s.radar?.stormCell) {
    const c = s.radar.stormCell;
    lines.push(`📡 Zelle ${c.distKm} km ${['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][Math.round(c.bearing / 45) % 8]}, Kern ${c.maxMmH} mm/h${s.radar.motion ? `, zieht mit ${s.radar.motion.speedKmh} km/h` : ''}`);
  }
  if (s.eta && s.eta.minutes <= 180) lines.push(`⏱ Ankunft ca. ${fmtTime(s.eta.at, tz)} (in ${s.eta.lo != null && s.eta.hi - s.eta.lo >= 3 ? `${s.eta.lo}–${s.eta.hi}` : s.eta.minutes} min, ${s.eta.source})`);
  if (s.hail.maxCm >= 1) lines.push(`🧊 Hagel: ${s.hail.label}`);
  if (s.gust.expectedKmh >= 50) lines.push(`💨 Böen: bis ~${s.gust.expectedKmh} km/h (${s.gust.label})`);
  if ((s.station.rainRate ?? 0) >= 5) lines.push(`🌧 Regen: ${s.station.rainRate} mm/h`);
  return lines.join('\n');
}

// Entscheidet anhand des neuen Status und des gespeicherten Zustands, welche Meldungen rausgehen.
export function decide(s, st = {}, now = Date.now(), cfg = {}) {
  const tz = cfg.tz || 'Europe/Berlin';
  const minLevel = cfg.minLevel ?? 2;
  st = { notifiedLevel: 0, notifiedAt: 0, gustNotified: 0, jumpAt: 0, outflowAt: 0, imminentSent: false, alertIds: [], alertRemind: [], outlookDay: null, rainLvl: 0, anvilAt: 0, rainStartSent: false, ...st };
  const msgs = [];
  const L = s.lightning;
  const push = (m) => msgs.push({ tags: [], ...m });

  // 1) Eskalation
  if (s.level > st.notifiedLevel && s.level >= minLevel) {
    push({ title: `${s.emoji} ${s.levelName}: ${s.headline}`, message: stormDetails(s, tz) || s.reasons.join('\n'), priority: LEVEL_TO_PRIORITY[s.level], tags: ['zap', s.level >= 4 ? 'rotating_light' : 'warning'], kind: 'level' });
    st.notifiedLevel = s.level; st.notifiedAt = now;
  }
  // 2) Gewitter unmittelbar bevorstehend
  if (s.eta && s.eta.minutes <= 15 && L.active && !st.imminentSent && s.level >= 3) {
    push({ title: `⏱ Gewitter in ~${s.eta.minutes} min da`, message: stormDetails(s, tz), priority: 5, tags: ['hourglass'], kind: 'imminent' });
    st.imminentSent = true;
  }
  // 3) Gemessene Sturmböe
  const g = s.gust.measuredKmh ?? 0;
  if (g >= 60 && g >= st.gustNotified + 10) {
    push({ title: `💨 Sturmböe gemessen: ${g} km/h`, message: `Deine Station hat eine Böe von ${g} km/h registriert.`, priority: g >= 75 ? 5 : 4, tags: ['dash'], kind: 'gust' });
    st.gustNotified = g;
  }
  // 4) Blitzsprung
  if (L.jump && now - st.jumpAt > 30 * MIN && L.nearestKm != null && L.nearestKm <= 30) {
    push({ title: '⚡ Gewitter verstärkt sich rasch', message: `Blitzrate sprunghaft gestiegen (${L.strikesPrev10} → ${L.strikes10} in 10 min). Erhöhtes Risiko für Hagel und Sturmböen.`, priority: 4, tags: ['chart_with_upwards_trend'], kind: 'jump' });
    st.jumpAt = now;
  }
  // 5) Böenfront an der Station
  if (s.station.outflow && L.active && now - st.outflowAt > 30 * MIN) {
    push({ title: '🌪 Böenfront erreicht dich', message: `Druck +${s.station.pressJump} hPa, Temperatur −${s.station.tempDrop} °C in kurzer Zeit. Fenster schließen, Gegenstände sichern!`, priority: 5, tags: ['warning'], kind: 'outflow' });
    st.outflowAt = now;
  }
  // 5b) Starkregen nach DWD-Schwellen (gemessen, letzte Stunde)
  const r1 = s.station.rain1h ?? 0, rl = r1 >= 35 ? 3 : r1 >= 25 ? 2 : r1 >= 15 ? 1 : 0;
  if (rl > st.rainLvl) {
    const t = ['', 'Starkregen', 'Heftiger Starkregen', 'Extrem heftiger Starkregen'][rl];
    push({ title: `🌧 ${t}: ${r1} l/m² in 1 h`, message: `Deine Station hat in der letzten Stunde ${r1} l/m² gemessen${s.station.rainRate ? `, aktuell ${s.station.rainRate} mm/h` : ''}. Keller, Lichtschächte und Abflüsse im Blick behalten.`, priority: rl >= 2 ? 5 : 4, tags: ['cloud_with_rain'], kind: 'rain' });
    st.rainLvl = rl;
  } else if (r1 < 5) st.rainLvl = 0;
  // 5c) Sonneneinbruch bei Gewitter in der Nähe (Amboss) – frühes Zeichen
  if (s.reasons.some((x) => x.startsWith('Sonne bricht ein')) && now - st.anvilAt > 60 * MIN) {
    const d = s.station.solarDrop;
    push({ title: '🌥 Gewitterschirm zieht auf', message: `Die Sonnenstrahlung ist von ${d.from} auf ${d.to} W/m² gefallen (−${d.pct} %), während in der Nähe Gewitter sind. Das Gewitter rückt näher.`, priority: 3, tags: ['cloud'], kind: 'anvil' });
    st.anvilAt = now;
  }
  // 5d) Regenbeginn bei Gewitter in der Nähe
  if (s.station.raining && L.active && (L.nearestKm ?? 99) <= 15 && !st.rainStartSent) {
    push({ title: '🌧 Regen setzt ein – das Gewitter ist da', message: stormDetails(s, tz) || 'Dein Regensensor meldet Regen, Blitze sind in der Nähe.', priority: 4, tags: ['umbrella'], kind: 'rainstart' });
    st.rainStartSent = true;
  } else if (s.station.raining === false && !L.active) st.rainStartSent = false;

  // 6) Offizielle DWD-Warnungen
  //    neu → sofort mit Zeitraum („wann was“); bei späterem Beginn zusätzlich Erinnerung ~45 min vorher
  for (const a of s.alerts || []) {
    const ph = phase(a, now), pre = isPreInfo(a), sev = SEV_PRIO[a.severity] || 3;
    if (ph === 'expired') continue;
    if (!st.alertIds.includes(a.id)) {
      const title = pre ? `📢 DWD-Vorabinformation: ${eventName(a)}` : ph === 'upcoming' ? `🔔 DWD-Warnung ab ${startText(a, now, tz)}: ${eventName(a)}` : `⚠️ DWD-Warnung: ${eventName(a)}`;
      const hz = hazards(a), rec = recommendations(a);
      const message = [`🕑 ${timingText(a, now, tz)}`, (a.description || '').trim().slice(0, 450), hz ? `Gefahren: ${hz}` : null, rec.length ? `→ ${rec.join('\n→ ')}` : null].filter(Boolean).join('\n');
      push({ title, message, priority: pre ? Math.min(sev, 3) : ph === 'upcoming' ? Math.min(sev, 4) : sev, tags: ['loudspeaker'], kind: 'dwd', tag: `dwd-${a.id}` });
      if (ph === 'upcoming' && onsetMs(a) - now < 60 * MIN) st.alertRemind.push(a.id); // beginnt ohnehin gleich
    } else if (ph === 'upcoming' && !pre && sev >= 3 && !st.alertRemind.includes(a.id) && onsetMs(a) - now <= 45 * MIN) {
      push({ title: `⏰ In ${relMin((onsetMs(a) - now) / MIN)}: ${eventName(a)}`, message: `Die DWD-Warnung gilt ${windowText(a, now, tz)}.${hazards(a) ? `\nGefahren: ${hazards(a)}` : ''}`, priority: Math.max(sev, 4), tags: ['alarm_clock'], kind: 'dwd', tag: `dwd-${a.id}` });
      st.alertRemind.push(a.id);
    }
  }
  st.alertIds = (s.alerts || []).map((a) => a.id);
  st.alertRemind = st.alertRemind.filter((id) => st.alertIds.includes(id));

  // 7) Entwarnung (30/30-Regel) bzw. stilles Zurücksetzen
  if (st.notifiedLevel >= 2 && !L.active && s.level <= 1) {
    push({ title: '✅ Entwarnung', message: 'Seit 30 Minuten keine Blitze mehr im Umkreis von 40 km.', priority: 2, tags: ['white_check_mark'], kind: 'allclear' });
    st.notifiedLevel = s.level; st.notifiedAt = now; st.gustNotified = 0; st.imminentSent = false;
  } else if (s.level < st.notifiedLevel && now - st.notifiedAt > 30 * MIN) {
    st.notifiedLevel = s.level; st.notifiedAt = now;
  }

  // 8) Tagesausblick am Morgen
  const day = localDay(now, tz), hr = localHour(now, tz);
  if (s.env && s.env.potential >= 2 && hr >= 7 && hr < 10 && st.outlookDay !== day) {
    const e = s.env;
    push({ title: `🌩 Gewitterausblick: Potenzial ${e.potentialLabel} (${e.probability} %)`,
      message: [`Organisation: ${e.organisation}`, `CAPE bis ${e.capeMax12} J/kg, Scherung ${e.shear06 ?? '–'} m/s`, e.stormMotion ? `Zugrichtung: aus ${e.stormMotion.fromName} mit ~${e.stormMotion.speedKmh} km/h` : null, `Hagel: ${e.hail.label}`, `Böen: bis ~${e.gustPotentialKmh} km/h`].filter(Boolean).join('\n'),
      priority: e.potential >= 3 ? 3 : 2, tags: ['crystal_ball'], kind: 'outlook' });
    st.outlookDay = day;
  }

  const quiet = inQuietHours(now, cfg.quietHours, tz);
  return { messages: quiet ? msgs.filter((m) => m.priority >= 4) : msgs, state: st };
}

export async function sendNtfy(env, m) {
  if (!env.NTFY_TOPIC) return false;
  const server = (env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/$/, '');
  const body = { topic: env.NTFY_TOPIC, title: m.title, message: m.message || ' ', priority: m.priority, tags: m.tags };
  if (env.APP_URL) body.click = env.APP_URL;
  const res = await fetch(server, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return res.ok;
}
