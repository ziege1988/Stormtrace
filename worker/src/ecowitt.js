// Ecowitt: (a) offizielle Cloud-API v3 (api.ecowitt.net) und (b) direkter Upload der Station
// ("Benutzerdefinierter Server" / Ecowitt-Protokoll) an /ingest/<token>.

const f = (x) => { const n = parseFloat(x); return Number.isFinite(n) ? n : null; };

// Einheiten-Umrechnung anhand des mitgelieferten Einheitentextes
function conv(o, kind) {
  if (!o) return null;
  const v = f(o.value ?? o); if (v == null) return null;
  const u = String(o.unit || '').toLowerCase();
  switch (kind) {
    case 'temp': return u.includes('f') ? (v - 32) / 1.8 : v;
    case 'wind': return u.includes('mph') ? v * 1.609344 : u === 'm/s' ? v * 3.6 : u.includes('knot') ? v * 1.852 : v;
    case 'press': return u.includes('inhg') ? v * 33.8639 : u.includes('mmhg') ? v * 1.33322 : v;
    case 'rain': return u.includes('in') ? v * 25.4 : v;
    case 'dist': return u.includes('mi') ? v * 1.609344 : v;
    default: return v;
  }
}
const round = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

export function ecowittApiUrl(env, path = 'device/real_time') {
  const p = new URLSearchParams({
    application_key: env.ECOWITT_APP_KEY, api_key: env.ECOWITT_API_KEY, mac: env.ECOWITT_MAC,
    call_back: 'all', temp_unitid: '1', pressure_unitid: '3', wind_speed_unitid: '7', rainfall_unitid: '12',
  });
  return `https://api.ecowitt.net/api/v3/${path}?${p}`;
}

// Normalisiert die API-v3-Antwort. Feldnamen werden defensiv gesucht, da Ecowitt
// je nach Sensor (z. B. WS90 Piezo) unterschiedliche Gruppen liefert.
export function normalizeApiV3(json, now = Date.now()) {
  if (!json || String(json.code) !== '0' || !json.data) throw new Error(`Ecowitt-API: ${json?.msg || 'keine Daten'} (code ${json?.code})`);
  const d = json.data;
  const rain = d.rainfall_piezo || d.rainfall || {};
  const wind = d.wind || {};
  const L = d.lightning || {};
  const out = d.outdoor || {};
  const tsField = out.temperature?.time || wind.wind_speed?.time;
  return {
    t: tsField ? Math.min(now, f(tsField) * 1000) : now,
    tempC: round(conv(out.temperature, 'temp')),
    humidity: f(out.humidity?.value),
    dewC: round(conv(out.dew_point, 'temp')),
    pressHpa: round(conv(d.pressure?.relative || d.pressure?.absolute, 'press')),
    windKmh: round(conv(wind.wind_speed, 'wind')),
    gustKmh: round(conv(wind.wind_gust, 'wind')),
    windDir: f(wind.wind_direction?.value),
    rainRateMmH: round(conv(rain.rain_rate, 'rain')),
    rainEventMm: round(conv(rain.event, 'rain')),
    rainDailyMm: round(conv(rain.daily, 'rain')),
    strikeDistKm: round(conv(L.distance, 'dist')),
    strikeCount: f(L.count?.value ?? L.count),
    // Zeitpunkt des letzten Blitzes: steht bei Ecowitt am Entfernungswert
    strikeTime: f(L.distance?.time) ? f(L.distance.time) * 1000 : null,
    rain1hMm: round(conv(rain['1_hour'], 'rain')),
    raining: rain.state != null ? f(rain.state?.value ?? rain.state) === 1 : null,
    solarWm2: f(d.solar_and_uvi?.solar?.value),
    uvi: f(d.solar_and_uvi?.uvi?.value),
    battLightning: f(d.battery?.lightning_sensor?.value),
    feelsC: round(conv(out.feels_like, 'temp')),
    bgtC: round(conv(d.black_globe_temperature?.bgt, 'temp')),
    wbgtC: round(conv(d.black_globe_temperature?.wbgt, 'temp')),
    pAbsHpa: round(conv(d.pressure?.absolute, 'press')),
    source: 'ecowitt-api',
  };
}

// Ecowitt-Protokoll (Formular-Felder, imperiale Einheiten)
export function normalizeIngest(fields, now = Date.now()) {
  const g = (k) => f(fields[k]);
  const F2C = (x) => (x == null ? null : (x - 32) / 1.8);
  const mph = (x) => (x == null ? null : x * 1.609344);
  const inch = (x) => (x == null ? null : x * 25.4);
  const lt = g('lightning_time');
  return {
    t: now,
    tempC: round(F2C(g('tempf'))),
    humidity: g('humidity'),
    dewC: null,
    pressHpa: round(g('baromrelin') != null ? g('baromrelin') * 33.8639 : null),
    windKmh: round(mph(g('windspeedmph'))),
    gustKmh: round(mph(g('windgustmph'))),
    windDir: g('winddir'),
    rainRateMmH: round(inch(g('rrain_piezo') ?? g('rainratein'))),
    rainEventMm: round(inch(g('erain_piezo') ?? g('eventrainin'))),
    rainDailyMm: round(inch(g('drain_piezo') ?? g('dailyrainin'))),
    strikeDistKm: g('lightning'),
    strikeCount: g('lightning_num'),
    strikeTime: lt ? lt * 1000 : null,
    source: 'ecowitt-upload',
  };
}

export async function fetchEcowitt(env) {
  const res = await fetch(ecowittApiUrl(env), { headers: { 'user-agent': 'Stormtrace/1.0' } });
  if (!res.ok) throw new Error(`Ecowitt HTTP ${res.status}`);
  return res.json();
}

export async function fetchDeviceInfo(env) {
  const res = await fetch(ecowittApiUrl(env, 'device/info'));
  const j = await res.json();
  const lat = f(j?.data?.latitude), lon = f(j?.data?.longitude);
  return lat != null && lon != null ? { lat, lon, name: j.data.name } : null;
}
