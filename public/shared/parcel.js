// Stormtrace – Gewitterenergie aus den eigenen Stationswerten.
// Ein Luftpaket mit der an der Station gemessenen Temperatur und dem Taupunkt wird durch das
// Modell-Temperaturprofil (Open-Meteo) gehoben: trocken bis zur Wolkenbasis (LCL), darüber
// feucht-adiabatisch. Ergebnis: Bodenbasierte CAPE, Wolkenbasis und Lifted Index.
// Vereinfachung: ohne virtuelle Temperatur (unterschätzt CAPE um typ. 5–15 %).

const G = 9.81, CP = 1005, RD = 287.04, LV = 2.501e6, EPS = 0.622;
const es = (tC) => 6.112 * Math.exp((17.67 * tC) / (tC + 243.5)); // hPa
const rs = (tC, p) => (EPS * es(tC)) / Math.max(1, p - es(tC));
function moistLapse(tC, p) { // K/m
  const T = tC + 273.15, r = rs(tC, p);
  return (G * (1 + (LV * r) / (RD * T))) / (CP + (LV * LV * r * EPS) / (RD * T * T));
}

// station: {tempC, dewC, pressHpa (auf Meereshöhe), pAbsHpa?} · levels: Modellprofil [{z über Grund, p, t}] · elevM: Höhe der Station
export function localParcel(station, levels, elevM = 0) {
  const T0 = station?.tempC, Td0 = station?.dewC;
  if (T0 == null || Td0 == null || !levels?.length) return null;
  const pl = levels.filter((l) => l.p && l.t != null && l.z > 0).sort((a, b) => a.z - b.z);
  if (pl.length < 4) return null;
  const p0 = station.pAbsHpa ?? (station.pressHpa != null ? station.pressHpa * Math.exp(-elevM / 8430) : pl[0].p * Math.exp(pl[0].z / 8430));
  // Umgebung: Boden = Station, darüber Modell; Druck log-linear in der Höhe
  const env = [{ z: 0, p: p0, t: T0 }, ...pl.map((l) => ({ z: l.z, p: l.p, t: l.t }))];
  const at = (z) => {
    for (let i = 1; i < env.length; i++) if (z <= env[i].z) {
      const a = env[i - 1], b = env[i], f = (z - a.z) / (b.z - a.z);
      return { t: a.t + f * (b.t - a.t), p: Math.exp(Math.log(a.p) + f * (Math.log(b.p) - Math.log(a.p))) };
    }
    return null;
  };
  const lcl = Math.max(0, 125 * (T0 - Td0));
  const top = env[env.length - 1].z, dz = 50;
  let tp = T0, cape = 0, cin = 0, lfc = null, el = null, li = null;
  for (let z = dz; z <= top; z += dz) {
    const e = at(z); if (!e) break;
    tp = z <= lcl ? tp - 0.0098 * dz : tp - moistLapse(tp, e.p) * dz;
    const b = (G * (tp - e.t)) / (e.t + 273.15) * dz;
    if (b > 0) { cape += b; if (lfc == null) lfc = z; el = z; } else if (lfc == null) cin += b;
    if (li == null && e.p <= 500) li = Math.round((e.t - tp) * 10) / 10;
  }
  return { cape: Math.round(cape), cin: Math.round(cin), lcl: Math.round(lcl), lfc, el, li };
}
