// Demo-Szenario: kräftiges Gewitter zieht aus Westsüdwest mit ~40 km/h heran.
// Wird für die Demo-Ansicht der App und für die Tests verwendet.

const MIN = 60000;

export function demoSamples(now = Date.now(), minutes = 70) {
  const out = []; let count = 120;
  for (let m = minutes; m >= 0; m -= 2) {
    const t = now - m * MIN;
    const progress = (minutes - m) / minutes; // 0 … 1
    const dist = Math.max(3, Math.round(42 - progress * 34)); // 42 km -> 8 km
    const rate = Math.round(2 + progress * progress * 26); // Blitze pro 2 min
    const active = m <= 52;
    if (active) count += rate;
    const outflow = m <= 4;
    out.push({
      t, source: 'demo',
      tempC: outflow ? 28.6 - (4 - m) * 1.4 : 29.3 - progress * 0.8,
      humidity: 58 + progress * 10, dewC: 19.5,
      pressHpa: outflow ? 1006.4 + (4 - m) * 0.55 : 1006.9 - progress * 0.6,
      windKmh: outflow ? 32 : 8 + progress * 6, gustKmh: outflow ? 58 + (4 - m) * 6 : 14 + progress * 10, windDir: 245,
      rainRateMmH: m <= 2 ? 6 : 0, rainEventMm: m <= 2 ? 0.4 : 0, rainDailyMm: m <= 2 ? 0.4 : 0,
      strikeCount: count, strikeDistKm: active ? dist : 40, strikeTime: null,
    });
  }
  return out;
}

export function demoEnv() {
  return {
    hourTime: '', cape: 1850, capeMax12: 2100, liMin12: -6.2, cin: -25, shear06: 19.5, lapseRate: 7.1, freezingLevel: 3800,
    stormMotion: { dirToDeg: 65, toName: 'ONO', fromName: 'WSW', speedKmh: 41 },
    gustModelKmh: 64, gustPotentialKmh: 92, thunderHours: ['16:00', '17:00', '18:00'], thunderToday: true,
    hail: { minCm: 2, maxCm: 5, label: 'großer Hagel 2–5 cm möglich', ship: 1.4 },
    organisation: 'Superzellen möglich', probability: 85, potential: 3, potentialLabel: 'sehr hoch',
  };
}

// Synthetisches Radarraster (1 km), Zelle zieht von WSW auf das Zuhause zu
export function demoRadarGrid(now = Date.now(), radiusKm = 100) {
  const w = 2 * radiusKm + 1, h = w, home = { x: radiusKm, y: radiusKm };
  const frames = [];
  const dir = (65 * Math.PI) / 180, speed = 41 / 60; // km/min
  for (let m = -60; m <= 120; m += 5) {
    const t = Math.floor(now / (5 * MIN)) * 5 * MIN + m * MIN;
    const dt = (t - now) / MIN;
    const data = new Uint16Array(w * h);
    const cells = [
      { d0: 16, side: 0, amp: 1, r: 6 },
      { d0: 40, side: 14, amp: 0.6, r: 9 },
      { d0: -30, side: -25, amp: 0.4, r: 12 },
    ];
    for (const c of cells) {
      const along = -c.d0 + speed * dt; // entlang der Zugbahn, 0 = Zuhause
      const cx = home.x + along * Math.sin(dir) + c.side * Math.cos(dir);
      const cy = home.y - along * Math.cos(dir) + c.side * Math.sin(dir);
      const amp = c.amp * (dt > 30 ? Math.max(0.3, 1 - (dt - 30) / 120) : 1);
      const r = c.r;
      for (let y = Math.max(0, Math.floor(cy - 3 * r)); y < Math.min(h, cy + 3 * r); y++)
        for (let x = Math.max(0, Math.floor(cx - 3 * r)); x < Math.min(w, cx + 3 * r); x++) {
          const dd = ((x - cx) ** 2 + ((y - cy) * 1.6) ** 2) / (r * r);
          const core = Math.exp(-dd * 4) * 95, anvil = Math.exp(-dd * 0.7) * 6;
          const mmh = amp * (core + anvil);
          const v = Math.round((mmh * 100) / 12);
          if (v > data[y * w + x]) data[y * w + x] = v;
        }
    }
    frames.push({ t, data });
  }
  return { w, h, home, frames };
}
