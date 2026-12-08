// Route côtière Sainte-Maxime -> Agay : géocodage Nominatim (cache), itinéraire OSRM (cache),
// rééchantillonnage 15 m, altitude de chaussée, étapes -> cache/route.json (rapport dans rapport)
import fs from 'node:fs';
import path from 'node:path';
import { CACHE, CELLULE, W, H, local, r1, demander, pause, chargerAltitudes, altBilin } from './zone.mjs';

const PAS = 15;
// Points de passage, d'ouest en est. q = requête Nominatim, i = indice du résultat retenu.
// Pour une étape, le point géocodé sert aussi de référence "front de mer" (point de la route le plus proche).
export const POINTS = [
  { id: 'sainte-maxime', nom: 'Sainte-Maxime', q: 'Tour Carrée Sainte-Maxime', i: 2 },
  { id: 'issambres', nom: 'Les Issambres', q: 'Corniche des Issambres', i: 0, passage: true },
  { id: 'saint-aygulf', nom: 'Saint-Aygulf', q: 'Plage de Saint-Aygulf', i: 2 },
  { id: 'frejus', nom: 'Fréjus-Plage', q: 'Fréjus plage', i: 0 },
  { id: 'saint-raphael', nom: 'Saint-Raphaël', q: 'Casino Saint-Raphaël', i: 1 },
  { id: 'boulouris', nom: 'Boulouris', q: 'Plage de Boulouris', i: 0 },
  { id: 'le-dramont', nom: 'Le Dramont', q: 'Le Dramont', i: 3 },
  { id: 'agay', nom: 'Agay', q: "Plage d'Agay", i: 0 },
];
// Points de passage supplémentaires (géocodés aussi) insérés après l'id donné, pour forcer la route côtière.
// { apres: id, id, nom, q, i }
export const INTERMEDIAIRES = [
];

const fGeo = path.join(CACHE, 'geocode.json');
const geo = fs.existsSync(fGeo) ? JSON.parse(fs.readFileSync(fGeo, 'utf8')) : {};
async function geocoder(q, i) {
  const k = q + '#' + i;
  if (!geo[k]) {
    const b = await demander('https://nominatim.openstreetmap.org/search?format=json&limit=5&viewbox=6.52,43.53,7.06,43.21&bounded=1&q=' + encodeURIComponent(q));
    const r = JSON.parse(b)[i];
    if (!r) throw new Error('Nominatim : pas de résultat ' + k);
    geo[k] = { lon: +r.lon, lat: +r.lat, nom: r.display_name.slice(0, 80) };
    fs.writeFileSync(fGeo, JSON.stringify(geo, null, 1));
    await pause(1100);
  }
  return geo[k];
}

const sequence = [];
for (const p of POINTS) {
  sequence.push({ ...(await geocoder(p.q, p.i)), ...p });
  for (const x of INTERMEDIAIRES.filter((x) => x.apres === p.id)) sequence.push({ id: x.id, nom: x.nom, passage: true, ...(await geocoder(x.q, x.i ?? 0)), nom: x.nom });
}
const fOsrm = path.join(CACHE, 'osrm.json');
const cleSeq = sequence.map((s) => s.lon.toFixed(5) + ',' + s.lat.toFixed(5)).join(';');
let osrm = fs.existsSync(fOsrm) ? JSON.parse(fs.readFileSync(fOsrm, 'utf8')) : null;
if (!osrm || osrm.cle !== cleSeq) {
  const morceaux = [];
  const TAILLE = 5; // points par requête, un point partagé entre morceaux
  for (let a = 0; a < sequence.length - 1; a += TAILLE - 1) {
    const sub = sequence.slice(a, a + TAILLE);
    if (sub.length < 2) break;
    const coords = sub.map((s) => s.lon.toFixed(6) + ',' + s.lat.toFixed(6)).join(';');
    const b = await demander(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=true&continue_straight=true`);
    const j = JSON.parse(b);
    if (j.code !== 'Ok') throw new Error('OSRM : ' + j.code + ' ' + (j.message || ''));
    morceaux.push({ wp: sub.map((s) => s.id), route: j.routes[0] });
    await pause(1200);
  }
  osrm = { cle: cleSeq, morceaux };
  fs.writeFileSync(fOsrm, JSON.stringify(osrm));
}

// --- Géométrie locale, concaténée
const poly = []; // [x,z]
const pasLog = []; // {nom, ref, dist}
for (const m of osrm.morceaux) {
  const p = m.route.geometry.coordinates.map(([lo, la]) => local(lo, la));
  if (poly.length && Math.hypot(p[0][0] - poly.at(-1)[0], p[0][1] - poly.at(-1)[1]) < 1) p.shift();
  poly.push(...p);
  for (const leg of m.route.legs) for (const s of leg.steps) pasLog.push({ nom: s.name || '', ref: s.ref || '', dist: s.distance });
}
// rééchantillonnage tous les ~15 m
const seg = [0];
for (let i = 1; i < poly.length; i++) seg.push(seg[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
const total = seg.at(-1), n = Math.round(total / PAS) + 1;
const pas = total / (n - 1); // ≈ 15 m
const pts = [];
let j = 1;
for (let k = 0; k < n; k++) {
  const s = k * pas;
  while (j < poly.length - 1 && seg[j] < s) j++;
  const l = seg[j] - seg[j - 1], t = l > 0 ? (s - seg[j - 1]) / l : 0;
  pts.push([poly[j - 1][0] + (poly[j][0] - poly[j - 1][0]) * t, poly[j - 1][1] + (poly[j][1] - poly[j - 1][1]) * t]);
}

// --- Altitude de chaussée : bilinéaire, gaussienne ~150 m, pente <= 12 %
const g = chargerAltitudes();
let alt = pts.map(([x, z]) => altBilin(g, x, z));
const sig = 150 / pas, R = Math.ceil(sig * 3);
const ker = []; for (let d = -R; d <= R; d++) ker.push(Math.exp(-0.5 * (d / sig) ** 2));
const brut = alt;
alt = brut.map((_, i) => { let s = 0, w = 0; for (let d = -R; d <= R; d++) { const q = i + d; if (q < 0 || q >= brut.length) continue; s += brut[q] * ker[d + R]; w += ker[d + R]; } return s / w; });
const dmax = 0.12 * pas;
for (let p = 0; p < 3; p++) {
  for (let i = 1; i < alt.length; i++) alt[i] = Math.min(alt[i - 1] + dmax, Math.max(alt[i - 1] - dmax, alt[i]));
  for (let i = alt.length - 2; i >= 0; i--) alt[i] = Math.min(alt[i + 1] + dmax, Math.max(alt[i + 1] - dmax, alt[i]));
}
const sortie = pts.map(([x, z], i) => [r1(x), r1(z), Math.round(alt[i] * 10) / 10]);

// --- Étapes : point de la route le plus proche du front de mer, ordre strictement croissant
const etapes = [];
let prec = -1;
for (const p of sequence.filter((s) => !s.passage)) {
  const [fx, fz] = local(p.lon, p.lat);
  let best = -1, bd = Infinity;
  for (let i = prec + 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - fx, pts[i][1] - fz); if (d < bd) { bd = d; best = i; } }
  etapes.push({ id: p.id, nom: p.nom, s: Math.round(best * pas), index: best, dist_front: Math.round(bd) });
  prec = best;
}

// --- Rapport : voies, proximité de la mer
const voies = [];
for (const s of pasLog) {
  const nom = [s.ref, s.nom].filter(Boolean).join(' ') || '(sans nom)';
  if (voies.length && voies.at(-1).nom === nom) voies.at(-1).dist += s.dist; else voies.push({ nom, dist: s.dist });
}
let pres = 0;
const RAY = Math.ceil(500 / CELLULE);
const loin = [];
for (let i = 0; i < pts.length; i++) {
  const c = Math.floor(pts[i][0] / CELLULE), r = H - 1 - Math.floor(pts[i][1] / CELLULE);
  let ok = false;
  for (let dr = -RAY; dr <= RAY && !ok; dr++) for (let dc = -RAY; dc <= RAY && !ok; dc++) {
    if (dc * dc + dr * dr > RAY * RAY) continue;
    const rr = r + dr, cc = c + dc;
    if (rr < 0 || rr >= H || cc < 0 || cc >= W) continue;
    if (g[rr * W + cc] === 0) ok = true;
  }
  if (ok) pres++; else loin.push(i);
}
const troncons = []; let a = -1;
for (let k = 0; k <= loin.length; k++) {
  if (a < 0) { a = k; continue; }
  if (k < loin.length && loin[k] === loin[k - 1] + 1) continue;
  const d = loin[a], f = loin[k - 1];
  if (a < loin.length && (f - d) * pas > 300) troncons.push(`${Math.round(d * pas)}-${Math.round(f * pas)} m`);
  a = k;
}
const rapport = {
  longueur_km: +(total / 1000).toFixed(2), points: pts.length, pas: +pas.toFixed(2),
  part_500m_mer: +(100 * pres / pts.length).toFixed(1), troncons_loin_300m: troncons,
  voies: voies.filter((v) => v.dist >= 50).map((v) => `${v.nom} (${(v.dist / 1000).toFixed(1)} km)`),
  alt_max: +Math.max(...alt).toFixed(1), etapes,
};
fs.writeFileSync(path.join(CACHE, 'route.json'), JSON.stringify({ pas, pts: sortie, etapes, rapport }));
console.log(JSON.stringify(rapport, null, 1));
