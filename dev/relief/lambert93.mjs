// WGS84 (lon, lat en degrés) <-> Lambert-93 (EPSG:2154), formules IGN (projection conique conforme).
const a = 6378137, f = 1 / 298.257222101, e = Math.sqrt(2 * f - f * f);
const lat0 = 46.5 * Math.PI / 180, lon0 = 3 * Math.PI / 180;
const p1 = 44 * Math.PI / 180, p2 = 49 * Math.PI / 180;
const X0 = 700000, Y0 = 6600000;
const m = (p) => Math.cos(p) / Math.sqrt(1 - e * e * Math.sin(p) ** 2);
const t = (p) => Math.tan(Math.PI / 4 - p / 2) / ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2);
const n = (Math.log(m(p1)) - Math.log(m(p2))) / (Math.log(t(p1)) - Math.log(t(p2)));
const F = m(p1) / (n * t(p1) ** n);
const r0 = a * F * t(lat0) ** n;
export function versL93(lon, lat) {
  const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
  const r = a * F * t(p) ** n, th = n * (l - lon0);
  return { x: X0 + r * Math.sin(th), y: Y0 + r0 - r * Math.cos(th) };
}
export function depuisL93(x, y) {
  const dx = x - X0, dy = r0 - (y - Y0);
  const r = Math.sign(n) * Math.hypot(dx, dy), th = Math.atan2(dx / r, dy / r) ;
  const tt = (r / (a * F)) ** (1 / n);
  let p = Math.PI / 2 - 2 * Math.atan(tt);
  for (let i = 0; i < 8; i++) p = Math.PI / 2 - 2 * Math.atan(tt * ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2));
  return { lon: (th / n + lon0) * 180 / Math.PI, lat: p * 180 / Math.PI };
}
