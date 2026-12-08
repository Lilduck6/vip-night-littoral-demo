// Orchestrateur : lance les étapes (relançables, cache dans dev/relief/cache/) puis écrit
// public/assets/littoral/{relief.png, littoral.json, SOURCES.txt} et cache/apercu.png.
//   node construire.mjs            (tout)
//   node construire.mjs --sans-reseau   (n'utilise que le cache déjà présent pour les étapes réseau)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DIR, CACHE, SORTIE, CELLULE, W, H, XMIN, YMIN, local } from './zone.mjs';
import { encoderPNG } from './png.mjs';
import { reperes } from './reperes.mjs';

const sansReseau = process.argv.includes('--sans-reseau');
for (const script of ['telecharger.mjs', 'batiments.mjs', 'route.mjs']) {
  if (sansReseau && !fs.existsSync(path.join(CACHE, { 'telecharger.mjs': 'alt30.f32', 'batiments.mjs': 'bat30.u8', 'route.mjs': 'route.json' }[script]))) throw new Error(script + ' : pas de cache');
  console.log('=== ' + script);
  execFileSync(process.execPath, [path.join(DIR, script)], { stdio: ['ignore', 'inherit', 'inherit'] });
}

const rb = fs.readFileSync(path.join(CACHE, 'alt30.f32'));
const alt = new Float32Array(rb.buffer, rb.byteOffset, W * H);
const lum = fs.readFileSync(path.join(CACHE, 'bat30.u8'));
const route = JSON.parse(fs.readFileSync(path.join(CACHE, 'route.json'), 'utf8'));
const rep = await reperes();
console.log(rep.journal.join('\n'));

// ---------- relief.png
fs.mkdirSync(SORTIE, { recursive: true });
const rgb = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H; i++) {
  const h16 = Math.round(Math.min(700, Math.max(0, alt[i])) / 700 * 65535);
  rgb[i * 3] = h16 >> 8; rgb[i * 3 + 1] = h16 & 255; rgb[i * 3 + 2] = lum[i];
}
const png = encoderPNG(W, H, rgb);
fs.writeFileSync(path.join(SORTIE, 'relief.png'), png);

// ---------- littoral.json
const etapes = route.etapes.map(({ id, nom, s, index }) => ({ id, nom, s, index }));
const json = {
  version: 1,
  grille: { origine: { x: XMIN, y: YMIN }, cellule: CELLULE, largeur: W, hauteur: H, hmax: 700, ligne0: 'nord' },
  route: { pas: 15, pts: route.pts },
  etapes,
  reperes: rep.reperes.map(({ osm, ...r }) => r),
  digues: rep.digues,
  rails: rep.rails,
};
const txt = JSON.stringify(json);
fs.writeFileSync(path.join(SORTIE, 'littoral.json'), txt);
fs.writeFileSync(path.join(SORTIE, 'SOURCES.txt'), [
  'Altitudes : IGN, RGE ALTI, Licence Ouverte Etalab 2.0',
  '  https://data.geopf.fr/wms-r/wms (couche ELEVATION.ELEVATIONGRIDCOVERAGE, Géoplateforme IGN)',
  'Bâtiments, routes, repères : © contributeurs OpenStreetMap, ODbL (https://www.openstreetmap.org/copyright)',
  '  Bâtiments, repères, digues, voies ferrées : https://overpass-api.de/api/interpreter',
  '  Itinéraire de la route : https://router.project-osrm.org (OSRM, données OSM)',
  '  Géocodage des points de passage : https://nominatim.openstreetmap.org',
  '',
].join('\n'));

// ---------- contrôles lumières
const moyenne = (cx, cz, rayon) => { // lumière moyenne autour d'un point local
  const c0 = Math.floor(cx / CELLULE), r0 = H - 1 - Math.floor(cz / CELLULE), R = Math.ceil(rayon / CELLULE); let s = 0, n = 0;
  for (let dr = -R; dr <= R; dr++) for (let dc = -R; dc <= R; dc++) { const r = r0 + dr, c = c0 + dc; if (r >= 0 && r < H && c >= 0 && c < W && dc * dc + dr * dr <= R * R) { s += lum[r * W + c]; n++; } }
  return n ? s / n : 0;
};
const centres = { 'sainte-maxime': [6.6366, 43.3105], 'saint-aygulf': [6.7224, 43.3859], frejus: [6.7370, 43.4330], 'saint-raphael': [6.7690, 43.4250], boulouris: [6.8030, 43.4170], agay: [6.8570, 43.4330] };
console.log('Lumière moyenne (0-255, rayon 300 m) :', Object.entries(centres).map(([k, [lo, la]]) => `${k} ${moyenne(...local(lo, la), 300).toFixed(0)}`).join(' | '));
let sf = 0, nf = 0; for (let i = 0; i < W * H; i++) if (alt[i] > 150) { sf += lum[i]; nf++; }
console.log(`Lumière moyenne sur relief > 150 m : ${(sf / nf).toFixed(1)} ; mer (alt = 0) : ${(() => { let m = 0; for (let i = 0; i < W * H; i++) if (alt[i] === 0 && lum[i] > m) m = lum[i]; return 'max ' + m; })()}`);

// ---------- aperçu
const S = Math.max(1, W / 1400), pw = Math.floor(W / S), ph = Math.floor(H / S);
const img = Buffer.alloc(pw * ph * 3);
const hh = (c, r) => alt[Math.min(H - 1, Math.max(0, r)) * W + Math.min(W - 1, Math.max(0, c))];
for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
  const c = Math.floor(x * S), r = Math.floor(y * S), h = hh(c, r), k = (y * pw + x) * 3;
  const dx = hh(c + 1, r) - hh(c - 1, r), dy = hh(c, r + 1) - hh(c, r - 1); // dy : vers le sud
  const sh = Math.min(1, Math.max(0, 0.55 + (-dx * 0.7 + -dy * 0.7) / (2 * CELLULE) * 0.9)); // lumière du nord-ouest
  let R, G, B;
  if (h <= 0) { R = 25; G = 60; B = 110; } else { const t = Math.min(1, h / 500); R = (90 + 100 * t) * sh; G = (130 + 60 * t) * sh; B = (80 + 50 * t) * sh; }
  const l = lum[r * W + c] / 255;
  if (l > 0) { R = R * (1 - l) + 255 * l; G = G * (1 - l) + 220 * l; B = B * (1 - l) + 40 * l; }
  img[k] = R; img[k + 1] = G; img[k + 2] = B;
}
const px = ([x, z]) => [Math.round(x / CELLULE / S), Math.round((H - z / CELLULE) / S)];
const dot = (x, y, rad, col) => { for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++) if (i * i + j * j <= rad * rad) { const a = x + i, b = y + j; if (a >= 0 && a < pw && b >= 0 && b < ph) { const k = (b * pw + a) * 3; img[k] = col[0]; img[k + 1] = col[1]; img[k + 2] = col[2]; } } };
const ligne = (p, q, rad, col) => { const [x0, y0] = px(p), [x1, y1] = px(q), n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1); for (let i = 0; i <= n; i++) dot(Math.round(x0 + (x1 - x0) * i / n), Math.round(y0 + (y1 - y0) * i / n), rad, col); };
for (const r of rep.rails) for (let i = 1; i < r.pts.length; i++) ligne(r.pts[i - 1], r.pts[i], 0, r.pont ? [255, 140, 0] : [60, 60, 60]);
for (const d of rep.digues) for (let i = 1; i < d.pts.length; i++) ligne(d.pts[i - 1], d.pts[i], 0, [255, 255, 255]);
for (let i = 1; i < route.pts.length; i++) ligne(route.pts[i - 1], route.pts[i], 1, [235, 30, 30]);
for (const e of route.etapes) { const [x, y] = px(route.pts[e.index]); dot(x, y, 6, [0, 0, 0]); dot(x, y, 4, [0, 255, 255]); }
for (const r of rep.reperes) if (r.trouve) { const [x, y] = px(r.centre); dot(x, y, 3, [0, 0, 0]); dot(x, y, 2, [60, 255, 60]); }
fs.writeFileSync(path.join(CACHE, 'apercu.png'), encoderPNG(pw, ph, img));

// ---------- bilan
const ko = (f) => (fs.statSync(f).size / 1024).toFixed(0) + ' Ko';
console.log(`relief.png ${ko(path.join(SORTIE, 'relief.png'))}${png.length > 3e6 ? '  ATTENTION > 3 Mo' : ''} | littoral.json ${ko(path.join(SORTIE, 'littoral.json'))}`);
console.log(`grille ${W}x${H} cellules de ${CELLULE} m, origine L93 (${XMIN}, ${YMIN}) ; route ${route.rapport.longueur_km} km ; apercu ${pw}x${ph}`);
