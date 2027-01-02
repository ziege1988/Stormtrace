// Stormtrace – Cloudflare Worker (kostenloser Tarif)
// • Cron alle 2 min: Station abfragen, Umgebung/Radar/DWD-Warnungen einbeziehen, analysieren, warnen
// • /api/*  : Daten für App und Widgets
// • /ingest/<INGEST_TOKEN> : optionaler Direkt-Upload der Ecowitt-Station (schneller als die Cloud-API)
// • alles andere: die PWA aus /public

import { isStormAlert } from '../../public/shared/dwd.js';
import { analyze } from '../../public/shared/analysis.js';
import { computeEnv, openMeteoUrl } from '../../public/shared/env.js';
import { updateStationRecords, updateEventRecords } from '../../public/shared/records.js';
import { analyzeRadar, brightSkyRadarUrl, decodeBrightSky } from '../../public/shared/radar-core.js';
import { phaseGrid, phaseUrl, buildPhase } from '../../public/shared/phase.js';
import { fetchEcowitt, fetchDeviceInfo, normalizeApiV3, normalizeIngest } from './ecowitt.js';
import { decide, sendNtfy } from './notify.js';
import { updateEvent } from '../../public/shared/archive.js';
import { calibrate } from '../../public/shared/eta.js';
import { updateHist } from '../../public/shared/hist.js';
import { generateVapid, sendWebPush, urgencyFor } from './webpush.js';

const MIN = 60000;
const KEEP_MIN = 180; // Verlauf: 3 h

// ---------- Speicher (D1 als einfacher Key-Value-Store; 100 000 Schreibvorgänge/Tag kostenlos) ----------
async function dbInit(env) {
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, start INTEGER NOT NULL, summary TEXT NOT NULL, detail TEXT NOT NULL)'),
  ]);
}
async function dbGet(env, k, fallback) {
  const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first();
  return r ? JSON.parse(r.v) : fallback;
}
async function dbPut(env, k, v) {
  await env.DB.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').bind(k, JSON.stringify(v)).run();
}

// ---------- Zustellung: Web Push (alle registrierten Geräte) + optional ntfy ----------
async function getVapid(env) {
  let v = await dbGet(env, 'vapid', null);
  if (!v) { v = await generateVapid(); await dbPut(env, 'vapid', v); }
  return v;
}
// Selbstkalibrierung der Ankunftszeit aus allen archivierten Gewittern
async function recalcCalib(env) {
  try { const all = await env.DB.prepare('SELECT summary FROM events ORDER BY start DESC LIMIT 100').all(); await dbPut(env, 'calib', calibrate(all.results.map((x) => JSON.parse(x.summary)))); } catch { /* optional */ }
}
async function deliver(env, m) {
  const out = { ntfy: false, push: 0, failed: 0 };
  try { out.ntfy = await sendNtfy(env, m); } catch { /* ntfy optional */ }
  const subs = await dbGet(env, 'push_subs', []);
  if (!subs.length) return out;
  const vapid = await getVapid(env);
  const subject = env.APP_URL || (await dbGet(env, 'push_origin', null)) || 'https://stormtrace.invalid';
  const payload = { title: m.title, body: m.message || '', priority: m.priority || 3, tag: m.tag || m.kind || null, t: Date.now() };
  const dead = [], now = Date.now();
  await Promise.all(subs.map(async (sub) => {
    try {
      const st = await sendWebPush(sub, payload, vapid, subject, { urgency: urgencyFor(m.priority || 3), ttl: (m.priority || 3) >= 4 ? 1800 : 6 * 3600, topic: m.tag || m.kind });
      if (st === 404 || st === 410) dead.push(sub.endpoint);
      else if (st >= 200 && st < 300) { out.push++; sub.lastOk = now; } else { out.failed++; sub.lastFail = now; sub.lastStatus = st; }
    } catch { out.failed++; sub.lastFail = now; }
  }));
  // Gesundheitsdaten je Gerät merken; abgelaufene Abos (404/410) entfernen und vermerken,
  // damit die App beim nächsten Öffnen „Push ist aus“ anzeigen und neu registrieren kann
  await dbPut(env, 'push_subs', subs.filter((x) => !dead.includes(x.endpoint)));
  if (dead.length) {
    const removed = (await dbGet(env, 'push_removed', [])).concat(subs.filter((x) => dead.includes(x.endpoint)).map((x) => ({ endpoint: x.endpoint, name: x.name, at: now })));
    await dbPut(env, 'push_removed', removed.slice(-10));
  }
  return out;
}

// Standort: 1) in der App eingestellt (D1), 2) Secrets/Variablen, 3) Koordinaten aus dem Ecowitt-Gerät
async function home(env) {
  const cfg = await dbGet(env, 'home_config', null);
  if (cfg) return cfg;
  if (env.HOME_LAT && env.HOME_LON) return { lat: +env.HOME_LAT, lon: +env.HOME_LON, name: env.HOME_NAME || 'Zuhause' };
  const cached = await dbGet(env, 'home', null);
  if (cached) return cached;
  const info = await fetchDeviceInfo(env).catch(() => null);
  if (info) { await dbPut(env, 'home', info); return info; }
  throw new Error('Standort unbekannt: bitte in der App unter Einstellungen → Standort festlegen');
}

function validateHome(b) {
  const lat = Number(b?.lat), lon = Number(b?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const name = String(b?.name || 'Zuhause').slice(0, 60);
  return { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, name };
}

// ---------- Externe kostenlose Dienste ----------
async function getEnvData(env, h, now) {
  const c = await dbGet(env, 'env', null);
  if (c && now - c.t < 30 * MIN) return c.data;
  const res = await fetch(openMeteoUrl(h.lat, h.lon));
  if (!res.ok) return c?.data ?? null;
  const om = await res.json();
  const data = computeEnv(om, now);
  await dbPut(env, 'env', { t: now, data });
  return data;
}
async function getAlerts(env, h, now) {
  const pick = (list) => (env.DWD_EVENTS === 'alle' ? list : list.filter(isStormAlert));
  const c = await dbGet(env, 'alerts', null);
  if (c && now - c.t < 5 * MIN) return pick(c.data);
  const res = await fetch(`https://api.brightsky.dev/alerts?lat=${h.lat}&lon=${h.lon}`);
  if (!res.ok) return pick(c?.data ?? []);
  const j = await res.json();
  const data = (j.alerts || []).map((a) => ({ id: String(a.alert_id || a.id), event: a.event_de || a.event_en, headline: a.headline_de || a.headline_en, description: a.description_de || a.description_en, severity: a.severity, urgency: a.urgency, certainty: a.certainty, instruction: a.instruction_de || a.instruction_en, effective: a.effective, onset: a.onset, expires: a.expires }));
  await dbPut(env, 'alerts', { t: now, data });
  return pick(data);
}
async function getRadarSummary(env, h, now, strikeDistKm) {
  if (env.RADAR_IN_WORKER === 'false') return null;
  const res = await fetch(brightSkyRadarUrl(h.lat, h.lon, 40, now, 25, 90));
  if (!res.ok) return null;
  const j = await res.json();
  // jüngstes gemessenes Bild unverändert (komprimiert) fürs Archiv aufheben
  const obs = (j.radar || []).filter((r) => Date.parse(r.timestamp) <= now + 150000 && typeof r.precipitation_5 === 'string');
  const last = obs[obs.length - 1];
  const frame = last ? { t: Date.parse(last.timestamp), b64: last.precipitation_5, meta: { bbox: j.bbox, latlon_position: j.latlon_position, geometry: j.geometry, distanceKm: 40 } } : null;
  const grid = await decodeBrightSky(j, 40);
  return { summary: analyzeRadar(grid, now, { strikeDistKm }), frame };
}

// ---------- Hauptablauf ----------
async function pipeline(env, { newSample = null, fetchStation = true } = {}) {
  const now = Date.now();
  await dbInit(env);
  const h = await home(env);
  let samples = await dbGet(env, 'samples', []);
  const errors = [];

  const lastUpload = [...samples].reverse().find((s) => s.source === 'ecowitt-upload');
  const uploadActive = lastUpload && now - lastUpload.t < 3 * MIN;
  if (newSample) samples.push(newSample);
  else if (fetchStation && !uploadActive && env.ECOWITT_API_KEY) {
    try {
      const raw = await fetchEcowitt(env);
      samples.push(normalizeApiV3(raw, now));
    } catch (e) { errors.push(String(e.message || e)); }
  }
  samples = samples.filter((s) => s.t >= now - KEEP_MIN * MIN).sort((a, b) => a.t - b.t);
  // doppelte Zeitstempel entfernen
  samples = samples.filter((s, i) => i === 0 || s.t !== samples[i - 1].t);

  const [envData, alerts] = await Promise.all([
    getEnvData(env, h, now).catch((e) => { errors.push('Open-Meteo: ' + e.message); return null; }),
    getAlerts(env, h, now).catch((e) => { errors.push('DWD-Warnungen: ' + e.message); return []; }),
  ]);

  // Radar nur bei Bedarf (Blitze, Regen oder Gewitterlage) – schont das CPU-Budget
  const calib = await dbGet(env, 'calib', null);
  let pre = analyze({ samples, env: envData, alerts, now, calib });
  let radar = null, radarFrame = null;
  const needRadar = pre.lightning.active || (pre.station.rainRate ?? 0) > 0 || (envData?.potential ?? 0) >= 1;
  if (needRadar) {
    const cached = await dbGet(env, 'radar', null);
    if (cached && now - cached.t < 5 * MIN) radar = cached.data;
    else {
      try {
        const r = await getRadarSummary(env, h, now, pre.lightning.nearest10Km ?? pre.lightning.nearestKm);
        if (r) { radar = r.summary; radarFrame = r.frame; await dbPut(env, 'radar', { t: now, data: radar }); }
      }
      catch (e) { errors.push('Radar: ' + e.message); }
    }
  }
  const status = radar ? analyze({ samples, env: envData, radar, alerts, now, calib }) : pre;
  if (calib) status.calib = calib;
  status.home = h; status.errors = errors;

  const st = await dbGet(env, 'notify', {});
  const { messages, state } = decide(status, st, now, { tz: env.TZ || 'Europe/Berlin', minLevel: +(env.MIN_NOTIFY_LEVEL || 2), quietHours: env.QUIET_HOURS || '' });
  for (const m of messages) { try { await deliver(env, m); } catch (e) { errors.push('Push: ' + e.message); } }
  status.sent = messages.map((m) => ({ t: now, title: m.title, priority: m.priority }));

  // Gewitter-Archiv
  try {
    const cur = await dbGet(env, 'event_current', null);
    const r = updateEvent(cur, status, now, { minLevel: +(env.ARCHIVE_MIN_LEVEL || 3), radarFrame });
    if (r.finished) {
      const { timeline, frames, radarMeta, ...summary } = r.finished;
      await env.DB.prepare('INSERT OR REPLACE INTO events (id, start, summary, detail) VALUES (?, ?, ?, ?)').bind(summary.id, summary.start, JSON.stringify(summary), JSON.stringify(r.finished)).run();
      await dbPut(env, 'records', updateEventRecords(await dbGet(env, 'records', null), summary, now)).catch(() => {});
      // Selbstkalibrierung der Ankunftszeit aus allen archivierten Gewittern neu berechnen
      await recalcCalib(env);
      const m = { title: `📁 Gewitter archiviert (Stufe ${summary.peakLevel})`, message: `${summary.durationMin} min · ${summary.strikesTotal} Blitze · max ${summary.maxRatePerMin}/min · nächster ${summary.nearestKm ?? '–'} km · Böe ${summary.maxGustKmh ?? '–'} km/h · Regen ${summary.rainSumMm ?? '–'} mm`, priority: 2, tags: ['card_file_box'] };
      await deliver(env, m).catch(() => {});
      status.sent.push({ t: now, title: m.title, priority: 2 });
    }
    if (r.ev) await dbPut(env, 'event_current', r.ev);
    else if (cur) await env.DB.prepare("DELETE FROM kv WHERE k = 'event_current'").run();
    status.event = r.ev ? { id: r.ev.id, start: r.ev.start, strikesTotal: r.ev.strikesTotal, peakLevel: r.ev.peakLevel, frames: r.ev.frames.length } : null;
  } catch (e) { errors.push('Archiv: ' + e.message); }

  // Stations-Rekorde am Wohnort fortschreiben
  try {
    if (status.station?.sampleAgeMin != null && status.station.sampleAgeMin <= 15) {
      const { rec } = updateStationRecords(await dbGet(env, 'records', null), status, now);
      await dbPut(env, 'records', rec);
    }
  } catch (e) { errors.push('Rekorde: ' + e.message); }

  const log = (await dbGet(env, 'log', [])).concat(status.sent).slice(-50);
  // 48-h-Verlauf (10-min-Abschnitte) für die Tablet-Grafiken; nur schreiben, wenn ein Abschnitt fertig ist
  const H = updateHist(await dbGet(env, 'hist', null), samples, now);
  await Promise.all([dbPut(env, 'samples', samples), dbPut(env, 'notify', state), dbPut(env, 'status', status), messages.length ? dbPut(env, 'log', log) : null, H.changed ? dbPut(env, 'hist', H.hist) : null]);
  return status;
}

// ---------- HTTP ----------
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store', ...extra } });

function authorized(req, env) {
  if (!env.APP_TOKEN) return true;
  const u = new URL(req.url);
  return req.headers.get('x-stormtrace-token') === env.APP_TOKEN || u.searchParams.get('token') === env.APP_TOKEN;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(pipeline(env).catch((e) => console.error('pipeline', e)));
  },

  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (req.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'x-stormtrace-token, content-type', 'access-control-allow-methods': 'GET, POST, DELETE' } });

    // Direkt-Upload der Station (Ecowitt-Protokoll). Pfad enthält den geheimen Token.
    if (p.startsWith('/ingest/')) {
      if (!env.INGEST_TOKEN || p !== `/ingest/${env.INGEST_TOKEN}`) return new Response('forbidden', { status: 403 });
      const fields = req.method === 'POST' ? Object.fromEntries(await req.formData()) : Object.fromEntries(url.searchParams);
      const sample = normalizeIngest(fields, Date.now());
      ctx.waitUntil(pipeline(env, { newSample: sample }).catch((e) => console.error('ingest', e)));
      return new Response('OK');
    }

    if (p.startsWith('/api/')) {
      if (!authorized(req, env)) return json({ error: 'unauthorized' }, 401);
      await dbInit(env);
      if (p === '/api/status') {
        let s = await dbGet(env, 'status', null);
        try {
          if (!s || Date.now() - s.updated > 5 * MIN || url.searchParams.has('refresh')) s = await pipeline(env);
        } catch (e) {
          if (!s) return json({ error: String(e.message || e) }, 409);
        }
        return json(s);
      }
      if (p === '/api/config') {
        if (req.method === 'POST') {
          // Ändern nur mit gesetztem App-Passwort, sonst könnte jeder deinen Standort verstellen
          if (!env.APP_TOKEN) return json({ error: 'Zum Speichern muss zuerst ein APP_TOKEN (App-Passwort) gesetzt sein.' }, 403);
          const h = validateHome(await req.json().catch(() => null));
          if (!h) return json({ error: 'Ungültige Koordinaten' }, 400);
          await dbPut(env, 'home_config', h);
          // standortabhängige Zwischenspeicher verwerfen
          await env.DB.prepare("DELETE FROM kv WHERE k IN ('env','radar','alerts','status')").run();
          return json({ ok: true, home: h, status: await pipeline(env, { fetchStation: false }) });
        }
        const cfg = await dbGet(env, 'home_config', null);
        const h = await home(env).catch(() => null);
        return json({ home: h, source: cfg ? 'app' : env.HOME_LAT ? 'secret' : h ? 'ecowitt' : null, canEdit: !!env.APP_TOKEN });
      }
      if (p === '/api/events') {
        const r = await env.DB.prepare('SELECT summary FROM events ORDER BY start DESC LIMIT 200').all();
        return json({ events: r.results.map((x) => JSON.parse(x.summary)) });
      }
      const em = /^\/api\/events\/([\w-]+)$/.exec(p);
      if (em) {
        const row = await env.DB.prepare('SELECT summary, detail FROM events WHERE id = ?').bind(em[1]).first();
        if (!row) return json({ error: 'nicht gefunden' }, 404);
        if (req.method === 'GET') return json(JSON.parse(row.detail));
        if (!env.APP_TOKEN) return json({ error: 'Zum Ändern muss ein APP_TOKEN gesetzt sein.' }, 403);
        if (req.method === 'DELETE') { await env.DB.prepare('DELETE FROM events WHERE id = ?').bind(em[1]).run(); await recalcCalib(env); return json({ ok: true }); }
        if (req.method === 'POST') {
          // eigene Beobachtungen nachtragen: gemessener Hagel, Schäden, Notiz
          const b = await req.json().catch(() => ({}));
          const patch = {
            hailMeasuredCm: b.hailMeasuredCm === '' || b.hailMeasuredCm == null ? null : Math.max(0, Math.min(20, Number(b.hailMeasuredCm))),
            damage: b.damage ? String(b.damage).slice(0, 300) : null,
            note: b.note ? String(b.note).slice(0, 1000) : null,
          };
          const summary = { ...JSON.parse(row.summary), ...patch }, detail = { ...JSON.parse(row.detail), ...patch };
          await env.DB.prepare('UPDATE events SET summary = ?, detail = ? WHERE id = ?').bind(JSON.stringify(summary), JSON.stringify(detail), em[1]).run();
          await dbPut(env, 'records', updateEventRecords(await dbGet(env, 'records', null), summary));
          return json({ ok: true, event: summary });
        }
      }
      if (p === '/api/push/key') return json({ publicKey: (await getVapid(env)).publicKey });
      if (p === '/api/push/subscribe' && req.method === 'POST') {
        const b = await req.json().catch(() => null), sub = b?.subscription;
        if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return json({ error: 'Ungültiges Abo' }, 400);
        const subs = (await dbGet(env, 'push_subs', [])).filter((x) => x.endpoint !== sub.endpoint);
        subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, name: String(b.name || 'Gerät').slice(0, 40), added: Date.now() });
        await dbPut(env, 'push_subs', subs.slice(-20));
        await dbPut(env, 'push_origin', url.origin);
        return json({ ok: true, devices: subs.length });
      }
      if (p === '/api/push/unsubscribe' && req.method === 'POST') {
        const b = await req.json().catch(() => null);
        const subs = (await dbGet(env, 'push_subs', [])).filter((x) => x.endpoint !== b?.endpoint);
        await dbPut(env, 'push_subs', subs);
        return json({ ok: true, devices: subs.length });
      }
      if (p === '/api/push/devices') return json({ devices: (await dbGet(env, 'push_subs', [])).map((x) => ({ name: x.name, added: x.added, host: new URL(x.endpoint).host, lastOk: x.lastOk ?? null, lastFail: x.lastFail ?? null })) });
      if (p === '/api/push/check' && req.method === 'POST') {
        // Ist genau dieses Gerät beim Server registriert? (für den Lebenszeichen-Check der App)
        const b = await req.json().catch(() => null);
        const sub = (await dbGet(env, 'push_subs', [])).find((x) => x.endpoint === b?.endpoint);
        const gone = (await dbGet(env, 'push_removed', [])).find((x) => x.endpoint === b?.endpoint);
        return json({ registered: !!sub, lastOk: sub?.lastOk ?? null, lastFail: sub?.lastFail ?? null, removedAt: gone?.at ?? null });
      }
      if (p === '/api/records') return json(await dbGet(env, 'records', { since: null, values: {} }));
      if (p === '/api/phase') {
        // Feuchtkugel-Raster für Schnee/Schneeregen im Radar; nur auf Anfrage (kalte Tage), 1 h gespeichert
        const now = Date.now(), c = await dbGet(env, 'phase', null);
        if (c && now - c.t < 60 * MIN) return json(c);
        const h = await home(env), g = phaseGrid(h.lat, h.lon);
        const res = await fetch(phaseUrl(g)).catch(() => null);
        const ph = res && res.ok ? buildPhase(await res.json(), g, now) : null;
        if (!ph) return json(c || { error: 'phase unavailable' }, c ? 200 : 502);
        await dbPut(env, 'phase', ph);
        return json(ph);
      }
      if (p === '/api/hist') return json(await dbGet(env, 'hist', { bins: [] }));
      if (p === '/api/history') return json({ samples: await dbGet(env, 'samples', []), log: await dbGet(env, 'log', []) });
      if (p === '/api/radar') {
        // Proxy + 4-Minuten-Cache für das App-Radar (Bright Sky / DWD RADOLAN)
        const h = await home(env);
        const dist = Math.min(150, Math.max(20, +(url.searchParams.get('dist') || 100)));
        const now = Date.now(); const slot = Math.floor(now / (4 * MIN)) * 4 * MIN;
        const cacheKey = new Request(`https://cache.stormtrace/radar/${h.lat},${h.lon},${dist},${slot}`);
        const cache = caches.default;
        let res = await cache.match(cacheKey);
        if (!res) {
          const up = await fetch(brightSkyRadarUrl(h.lat, h.lon, dist, slot, 60, 120));
          res = new Response(up.body, { status: up.status, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=240' } });
          if (up.ok) ctx.waitUntil(cache.put(cacheKey, res.clone()));
        }
        const out = new Response(res.body, res); out.headers.set('access-control-allow-origin', '*');
        return out;
      }
      if (p === '/api/test-notify') {
        const r = await deliver(env, { title: '⚡ Stormtrace Test', message: 'Benachrichtigungen funktionieren. Prioritäten 1–5 werden je nach Warnstufe verwendet.', priority: 3, tags: ['white_check_mark'], tag: 'test' });
        return json({ ok: r.ntfy || r.push > 0, ...r });
      }
      if (p === '/api/debug/ecowitt') {
        // Rohdaten zur Kontrolle der Feldnamen (Schlüssel werden nicht ausgegeben)
        try { const raw = await fetchEcowitt(env); return json({ raw, normalized: normalizeApiV3(raw) }); }
        catch (e) { return json({ error: String(e.message || e) }, 502); }
      }
      return json({ error: 'not found' }, 404);
    }

    return env.ASSETS.fetch(req);
  },
};
