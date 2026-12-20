// Stormtrace – Cloudflare Worker (kostenloser Tarif)
// • Cron alle 2 min: Station abfragen, Umgebung/Radar/DWD-Warnungen einbeziehen, analysieren, warnen
// • /api/*  : Daten für App und Widgets
// • /ingest/<INGEST_TOKEN> : optionaler Direkt-Upload der Ecowitt-Station (schneller als die Cloud-API)
// • alles andere: die PWA aus /public

import { analyze } from '../../public/shared/analysis.js';
import { computeEnv, openMeteoUrl } from '../../public/shared/env.js';
import { analyzeRadar, brightSkyRadarUrl, decodeBrightSky } from '../../public/shared/radar-core.js';
import { fetchEcowitt, fetchDeviceInfo, normalizeApiV3, normalizeIngest } from './ecowitt.js';
import { decide, sendNtfy } from './notify.js';

const MIN = 60000;
const KEEP_MIN = 180; // Verlauf: 3 h

// ---------- Speicher (D1 als einfacher Key-Value-Store; 100 000 Schreibvorgänge/Tag kostenlos) ----------
async function dbInit(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)').run();
}
async function dbGet(env, k, fallback) {
  const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first();
  return r ? JSON.parse(r.v) : fallback;
}
async function dbPut(env, k, v) {
  await env.DB.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').bind(k, JSON.stringify(v)).run();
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
  await dbPut(env, 'env', { t: now, data, raw: om });
  return data;
}
async function getAlerts(env, h, now) {
  const c = await dbGet(env, 'alerts', null);
  if (c && now - c.t < 5 * MIN) return c.data;
  const res = await fetch(`https://api.brightsky.dev/alerts?lat=${h.lat}&lon=${h.lon}`);
  if (!res.ok) return c?.data ?? [];
  const j = await res.json();
  const data = (j.alerts || []).map((a) => ({ id: String(a.alert_id || a.id), event: a.event_de || a.event_en, headline: a.headline_de || a.headline_en, description: a.description_de || a.description_en, severity: a.severity, onset: a.onset, expires: a.expires }));
  await dbPut(env, 'alerts', { t: now, data });
  return data;
}
async function getRadarSummary(env, h, now, strikeDistKm) {
  if (env.RADAR_IN_WORKER === 'false') return null;
  const res = await fetch(brightSkyRadarUrl(h.lat, h.lon, 40, now, 25, 90));
  if (!res.ok) return null;
  const grid = await decodeBrightSky(await res.json(), 40);
  return analyzeRadar(grid, now, { strikeDistKm });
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
    try { samples.push(normalizeApiV3(await fetchEcowitt(env), now)); } catch (e) { errors.push(String(e.message || e)); }
  }
  samples = samples.filter((s) => s.t >= now - KEEP_MIN * MIN).sort((a, b) => a.t - b.t);
  // doppelte Zeitstempel entfernen
  samples = samples.filter((s, i) => i === 0 || s.t !== samples[i - 1].t);

  const [envData, alerts] = await Promise.all([
    getEnvData(env, h, now).catch((e) => { errors.push('Open-Meteo: ' + e.message); return null; }),
    getAlerts(env, h, now).catch((e) => { errors.push('DWD-Warnungen: ' + e.message); return []; }),
  ]);

  // Radar nur bei Bedarf (Blitze, Regen oder Gewitterlage) – schont das CPU-Budget
  let pre = analyze({ samples, env: envData, alerts, now });
  let radar = null;
  const needRadar = pre.lightning.active || (pre.station.rainRate ?? 0) > 0 || (envData?.potential ?? 0) >= 1;
  if (needRadar) {
    const cached = await dbGet(env, 'radar', null);
    if (cached && now - cached.t < 5 * MIN) radar = cached.data;
    else {
      try { radar = await getRadarSummary(env, h, now, pre.lightning.nearest10Km ?? pre.lightning.nearestKm); if (radar) await dbPut(env, 'radar', { t: now, data: radar }); }
      catch (e) { errors.push('Radar: ' + e.message); }
    }
  }
  const status = radar ? analyze({ samples, env: envData, radar, alerts, now }) : pre;
  status.home = h; status.errors = errors;

  const st = await dbGet(env, 'notify', {});
  const { messages, state } = decide(status, st, now, { tz: env.TZ || 'Europe/Berlin', minLevel: +(env.MIN_NOTIFY_LEVEL || 2), quietHours: env.QUIET_HOURS || '' });
  for (const m of messages) { try { await sendNtfy(env, m); } catch (e) { errors.push('ntfy: ' + e.message); } }
  status.sent = messages.map((m) => ({ t: now, title: m.title, priority: m.priority }));

  const log = (await dbGet(env, 'log', [])).concat(status.sent).slice(-50);
  await Promise.all([dbPut(env, 'samples', samples), dbPut(env, 'notify', state), dbPut(env, 'status', status), messages.length ? dbPut(env, 'log', log) : null]);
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
    if (req.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'x-stormtrace-token, content-type', 'access-control-allow-methods': 'GET, POST' } });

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
        const ok = await sendNtfy(env, { title: '⚡ Stormtrace Test', message: 'Benachrichtigungen funktionieren. Prioritäten 1–5 werden je nach Warnstufe verwendet.', priority: 3, tags: ['white_check_mark'] });
        return json({ ok });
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
