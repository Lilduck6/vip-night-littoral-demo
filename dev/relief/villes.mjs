// Cuisson des 7 villes : ortho 2048², MNT 5 m, bâtiments BD TOPO (.bati.bin), arbres OSM, lieux singuliers.
// Relançable : tout le réseau est en cache dans dev/relief/cache/villes/. Sortie : public/assets/littoral/villes/.
//
// Format .bati.bin (petit-boutiste) :
//   en-tête 32 o : u32 'BATI'(0x49544142), u32 version=1, u32 nb, u32 npts, f32 ox, f32 oz, f32 echelle=0.25, u32 reserve=0
//   puis, dans l'ordre, chaque tableau commençant à un offset multiple de la taille de son élément (bourrage à 0) :
//   n Uint8[nb] | hauteur Uint16[nb] (dm) | sol Uint16[nb] (dm) | toit Uint8[nb] (dm/10... valeur = round(t*10), max 250)
//   | drapeaux Uint8[nb] (bit0 front de mer, bit1 commerce/services, bit2 construction légère) | x Uint16[npts] | z Uint16[npts]
//   x_local = ox + x*echelle ; z_local = oz + z*echelle ; anneaux concaténés dans l'ordre des bâtiments, sans point de fermeture, sens anti-horaire.
import fs from 'node:fs';
import path from 'node:path';
import { CACHE, SORTIE, XMIN, YMIN, local, demander, pause, altBilin, chargerAltitudes } from './zone.mjs';
import { depuisL93 } from './lambert93.mjs';
import { overpass } from './overpass.mjs';

const CV = path.join(CACHE, 'villes');
const OUT = path.join(SORTIE, 'villes');
fs.mkdirSync(CV, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
const PAUSE = 700;
// demander() abandonne sur les 4xx ; la Géoplateforme renvoie parfois un 400 passager : on réessaie ici, avec attente croissante.
async function demanderTenace(url, essais = 8) {
  let err;
  for (let i = 0; i < essais; i++) {
    try { return await demander(url, {}, 3, 3000); } catch (e) { err = e; console.log('  échec ' + e.message.slice(0, 60) + ' -> reprise'); await pause(4000 * (i + 1)); }
  }
  throw err;
}
const cote = 3000, N = 600, CEL = 5, OW = 2048, COULOIR = 350, TUILE = 1000;
const litt = JSON.parse(fs.readFileSync(path.join(SORTIE, 'littoral.json'), 'utf8'));
const pts = litt.route.pts;
const g30 = chargerAltitudes();
const avertissements = [];

// ---------- rectangles ----------
// Décalage de centre (m, local) : seulement quand la mer occupait ~50 % du carré (mesuré sur le MNT 30 m).
const DECALAGE = { 'sainte-maxime': [0, 600] };
const villes = litt.etapes.map((e) => {
  const p = pts[e.index], d = DECALAGE[e.id] || [0, 0];
  const x0 = Math.round((p[0] + d[0] - cote / 2) / 5) * 5, z0 = Math.round((p[1] + d[1] - cote / 2) / 5) * 5;
  return { id: e.id, nom: e.nom, s: e.s, rect: { x0, z0, x1: x0 + cote, z1: z0 + cote }, centre: [x0 + cote / 2, z0 + cote / 2] };
});

// ---------- ortho ----------
async function ortho(v) {
  const f = path.join(OUT, v.id + '.ortho.jpg');
  if (fs.existsSync(f) && fs.statSync(f).size > 100000) return;
  const r = v.rect;
  const url = `https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ORTHOIMAGERY.ORTHOPHOTOS&STYLES=&CRS=EPSG:2154&BBOX=${r.x0 + XMIN},${r.z0 + YMIN},${r.x1 + XMIN},${r.z1 + YMIN}&WIDTH=${OW}&HEIGHT=${OW}&FORMAT=image/jpeg`;
  const b = await demanderTenace(url);
  if (b[0] !== 0xff || b[1] !== 0xd8 || b.length < 100000) throw new Error(`ortho ${v.id} : réponse invalide (${b.length} o) ${b.subarray(0, 120).toString('latin1')}`);
  fs.writeFileSync(f, b);
  await pause(PAUSE);
}

// ---------- MNT 5 m ----------
async function mnt(v) {
  // RGE ALTI 1 m : la couche ELEVATIONGRIDCOVERAGE seule sert une grille d'environ 25 m (rivage en escalier)
  const f = path.join(CV, v.id + '.mnt-hr.f32');
  if (!(fs.existsSync(f) && fs.statSync(f).size === N * N * 4)) {
    const r = v.rect;
    const url = `https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES&STYLES=&FORMAT=${encodeURIComponent('image/x-bil;bits=32')}&CRS=EPSG:2154&BBOX=${r.x0 + XMIN},${r.z0 + YMIN},${r.x1 + XMIN},${r.z1 + YMIN}&WIDTH=${N}&HEIGHT=${N}`;
    const b = await demanderTenace(url);
    if (b.length !== N * N * 4) throw new Error(`mnt ${v.id} : ${b.length} octets : ${b.subarray(0, 150).toString('latin1')}`);
    fs.writeFileSync(f, b);
    await pause(PAUSE);
  }
  const b = fs.readFileSync(f);
  const brut = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const h = new Float32Array(N * N);
  for (let i = 0; i < h.length; i++) h[i] = Number.isFinite(brut[i]) && brut[i] > 0 && brut[i] > -100 ? brut[i] : 0;
  v.h5 = h;
  // PNG : R,G = altitude 16 bits (0..700 m), B = 0
  const rgb = Buffer.alloc(N * N * 3);
  for (let i = 0; i < h.length; i++) {
    const h16 = Math.round(Math.min(700, Math.max(0, h[i])) / 700 * 65535);
    rgb[i * 3] = h16 >> 8; rgb[i * 3 + 1] = h16 & 255;
  }
  const { encoderPNG } = await import('./png.mjs');
  fs.writeFileSync(path.join(OUT, v.id + '.mnt.png'), encoderPNG(N, N, rgb));
  // distance à la mer (m) en tout pixel, EDT exacte
  v.dmer = distanceMer(h);
}
// altitude 5 m (pixel le plus proche) ; null hors rect
function alt5(v, x, z) {
  const r = v.rect;
  if (x < r.x0 || x >= r.x1 || z <= r.z0 || z > r.z1) return null;
  const i = Math.min(N - 1, Math.floor((x - r.x0) / CEL)), j = Math.min(N - 1, Math.floor((r.z1 - z) / CEL));
  return v.h5[j * N + i];
}
function distanceMer(h) {
  const INF = 1e12, f = new Float64Array(N * N);
  let mer = 0;
  for (let i = 0; i < f.length; i++) { f[i] = h[i] <= 0.05 ? 0 : INF; if (h[i] <= 0.05) mer++; }
  if (!mer) return new Float32Array(N * N).fill(1e6);
  const d = new Float64Array(N), vv = new Int32Array(N), zz = new Float64Array(N + 1);
  const dt1 = (get, set) => {
    let k = 0; vv[0] = 0; zz[0] = -Infinity; zz[1] = Infinity;
    for (let q = 1; q < N; q++) {
      let s;
      while (true) {
        const p = vv[k];
        s = ((get(q) + q * q) - (get(p) + p * p)) / (2 * q - 2 * p);
        if (s <= zz[k]) k--; else break;
        if (k < 0) { k = 0; break; }
      }
      if (k >= 0 && s > zz[k]) { k++; vv[k] = q; zz[k] = s; zz[k + 1] = Infinity; } else { vv[0] = q; zz[0] = -Infinity; zz[1] = Infinity; k = 0; }
    }
    k = 0;
    for (let q = 0; q < N; q++) { while (zz[k + 1] < q) k++; d[q] = (q - vv[k]) ** 2 + get(vv[k]); }
    for (let q = 0; q < N; q++) set(q, d[q]);
  };
  for (let x = 0; x < N; x++) dt1((q) => f[q * N + x], (q, val) => { f[q * N + x] = val; });
  for (let y = 0; y < N; y++) dt1((q) => f[y * N + q], (q, val) => { f[y * N + q] = val; });
  const out = new Float32Array(N * N);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(f[i]) * CEL;
  return out;
}
function dMer(v, x, z) {
  const r = v.rect;
  if (x < r.x0 || x >= r.x1 || z <= r.z0 || z > r.z1) return null;
  const i = Math.min(N - 1, Math.floor((x - r.x0) / CEL)), j = Math.min(N - 1, Math.floor((r.z1 - z) / CEL));
  return v.dmer[j * N + i];
}

// ---------- WFS bâtiments ----------
const COUNT = 5000;
async function tuileWfs(tx, tz) {
  const feats = [];
  let idx = 0, pageNo = 0, total = null;
  while (true) {
    const f = path.join(CV, `wfs_${tx}_${tz}_${pageNo}.json`);
    let page;
    if (fs.existsSync(f)) page = JSON.parse(fs.readFileSync(f, 'utf8'));
    else {
      const xa = tx * TUILE + XMIN, ya = tz * TUILE + YMIN;
      const url = `https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:batiment&OUTPUTFORMAT=application/json&SRSNAME=EPSG:2154&BBOX=${xa},${ya},${xa + TUILE},${ya + TUILE},EPSG:2154&COUNT=${COUNT}&STARTINDEX=${idx}&SORTBY=cleabs`;
      const b = await demanderTenace(url);
      let j;
      try { j = JSON.parse(b.toString('utf8')); } catch (e) { throw new Error(`WFS ${tx},${tz} : réponse non JSON : ${b.subarray(0, 200).toString('latin1')}`); }
      page = { total: j.totalFeatures ?? j.numberMatched ?? null, feats: (j.features || []).map(reduire).filter(Boolean) };
      page.brut = (j.features || []).length;
      fs.writeFileSync(f, JSON.stringify(page));
      await pause(PAUSE);
    }
    feats.push(...page.feats);
    idx += page.brut;
    if (page.total == null || typeof page.total !== 'number') total = null; else total = page.total;
    const encore = page.brut > 0 && (total != null ? idx < total : page.brut >= COUNT);
    if (!encore) break;
    pageNo++;
  }
  return feats;
}
const airePoly = (a) => { let s = 0; for (let i = 0; i < a.length; i++) { const p = a[i], q = a[(i + 1) % a.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };
function reduire(ft) {
  const p = ft.properties || {}, g = ft.geometry;
  if (!g) return null;
  const polys = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : [];
  let best = null, ba = -1;
  for (const poly of polys) {
    const ring = poly[0].map((c) => [Math.round((c[0] - XMIN) * 100) / 100, Math.round((c[1] - YMIN) * 100) / 100]);
    const a = Math.abs(airePoly(ring));
    if (a > ba) { ba = a; best = ring; }
  }
  if (!best) return null;
  return { c: p.cleabs, n: p.nature, u: p.usage_1, h: p.hauteur, e: p.nombre_d_etages, a: p.altitude_minimale_sol, t0: p.altitude_minimale_toit, t1: p.altitude_maximale_toit, l: !!p.construction_legere, g: best };
}

// ---------- géométrie ----------
function dp(pts, tol) { // Douglas-Peucker sur une chaîne ouverte
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const pile = [[0, pts.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop();
    let dm = 0, im = -1;
    const [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, L = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      const d = L < 1e-9 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs(dx * (pts[i][1] - ay) - dy * (pts[i][0] - ax)) / L;
      if (d > dm) { dm = d; im = i; }
    }
    if (im >= 0 && dm > tol) { keep[im] = 1; pile.push([a, im], [im, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function simplifierAnneau(ring, tol) { // anneau fermé : coupe au point le plus éloigné du premier
  let r = ring.slice();
  if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
  if (r.length < 4) return r;
  let k = 0, dm = -1;
  for (let i = 1; i < r.length; i++) { const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]); if (d > dm) { dm = d; k = i; } }
  const a = dp(r.slice(0, k + 1), tol), b = dp([...r.slice(k), r[0]], tol);
  return [...a, ...b.slice(1, -1)];
}
function enveloppe(P) { // Andrew
  const p = P.map((q) => q).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const bas = [], haut = [];
  for (const q of p) { while (bas.length > 1 && cr(bas[bas.length - 2], bas[bas.length - 1], q) <= 0) bas.pop(); bas.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (haut.length > 1 && cr(haut[haut.length - 2], haut[haut.length - 1], q) <= 0) haut.pop(); haut.push(q); }
  bas.pop(); haut.pop();
  return bas.concat(haut);
}
function centroide(r) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length], c = p[0] * q[1] - q[0] * p[1]; a += c; cx += (p[0] + q[0]) * c; cz += (p[1] + q[1]) * c; }
  if (Math.abs(a) < 1e-6) return [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
  return [cx / (3 * a), cz / (3 * a)];
}
function dansPoly(r, x, z) {
  let d = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > z) !== (r[j][1] > z) && x < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) d = !d;
  return d;
}
function distPoly(r, x, z) {
  let m = Infinity;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length], dx = q[0] - p[0], dz = q[1] - p[1], L2 = dx * dx + dz * dz;
    const t = L2 ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / L2)) : 0;
    m = Math.min(m, Math.hypot(x - p[0] - t * dx, z - p[1] - t * dz));
  }
  return m;
}

// ---------- route : s cumulé, distance au couloir ----------
const sCum = new Float64Array(pts.length);
for (let i = 1; i < pts.length; i++) sCum[i] = sCum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
function surRoute(x, z) { // { d, s } plus proche segment
  let bi = 0, bd = Infinity;
  for (let i = 0; i < pts.length; i++) { const d = (pts[i][0] - x) ** 2 + (pts[i][1] - z) ** 2; if (d < bd) { bd = d; bi = i; } }
  let md = Infinity, ms = sCum[bi];
  for (let i = Math.max(0, bi - 1); i < Math.min(pts.length - 1, bi + 1); i++) {
    const p = pts[i], q = pts[i + 1], dx = q[0] - p[0], dz = q[1] - p[1], L2 = dx * dx + dz * dz;
    const t = L2 ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / L2)) : 0;
    const d = Math.hypot(x - p[0] - t * dx, z - p[1] - t * dz);
    if (d < md) { md = d; ms = sCum[i] + t * Math.sqrt(L2); }
  }
  return { d: md, s: ms };
}
const dansRect = (r, x, z) => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1;
// s d'étape = s mesuré sur les points (cohérent avec sCum)
const sEtape = litt.etapes.map((e) => sCum[e.index]);

// ---------- Overpass ----------
async function opCache(nom, requete) {
  const f = path.join(CV, nom + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const j = await overpass(requete);
  fs.writeFileSync(f, JSON.stringify(j));
  return j;
}
const bboxLL = (r) => {
  const cs = [[r.x0, r.z0], [r.x1, r.z0], [r.x0, r.z1], [r.x1, r.z1]].map(([x, z]) => depuisL93(x + XMIN, z + YMIN));
  const la = cs.map((c) => c.lat), lo = cs.map((c) => c.lon);
  return [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)].map((v) => v.toFixed(6)).join(',');
};
const PALMES = /phoenix|washingtonia|trachycarpus|palm|palmier/i;
async function arbres(v) {
  let j;
  try { j = await opCache('arbres_' + v.id, `[out:json][timeout:90];node["natural"="tree"](${bboxLL(v.rect)});out;`); }
  catch (e) { avertissements.push(`arbres ${v.id} : Overpass a échoué (${e.message.slice(0, 100)}) -> arbres:[]`); return []; }
  const L = [];
  for (const el of j.elements || []) {
    if (el.type !== 'node') continue;
    const [x, z] = local(el.lon, el.lat);
    if (!dansRect(v.rect, x, z)) continue;
    const t = el.tags || {};
    const k = PALMES.test([t.genus, t.species, t.taxon].filter(Boolean).join(' ')) ? 0 : 1;
    const dm = dMer(v, x, z);
    L.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, k, dm: dm ?? 1e6 });
  }
  L.sort((a, b) => a.dm - b.dm);
  const tot = L.length;
  if (tot > 1500) avertissements.push(`arbres ${v.id} : ${tot} arbres OSM, limité à 1500 (les plus proches de la mer)`);
  v.nArbresOsm = tot;
  return L.slice(0, 1500).map((a) => [a.x, a.z, a.k]);
}

// ---------- programme ----------
const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${m}`);
for (const v of villes) { log('ortho + MNT ' + v.id); await ortho(v); await mnt(v); }

// tuiles WFS à charger : intersectant un rect ou à portée du couloir
const tuiles = new Set();
const ajoute = (x0, z0, x1, z1) => { for (let tx = Math.floor(x0 / TUILE); tx <= Math.floor(x1 / TUILE); tx++) for (let tz = Math.floor(z0 / TUILE); tz <= Math.floor(z1 / TUILE); tz++) tuiles.add(tx + '_' + tz); };
for (const v of villes) ajoute(v.rect.x0, v.rect.z0, v.rect.x1 - 0.01, v.rect.z1 - 0.01);
for (const p of pts) ajoute(p[0] - COULOIR, p[1] - COULOIR, p[0] + COULOIR, p[1] + COULOIR);
log(`${tuiles.size} tuiles WFS`);
const parCle = new Map();
let nt = 0;
for (const t of [...tuiles].sort()) {
  const [tx, tz] = t.split('_').map(Number);
  for (const f of await tuileWfs(tx, tz)) if (!parCle.has(f.c)) parCle.set(f.c, f);
  if (++nt % 25 === 0) log(`tuiles ${nt}/${tuiles.size}, ${parCle.size} bâtiments`);
}
log(`${parCle.size} bâtiments BD TOPO uniques`);

// ---------- lieux ----------
const rep = Object.fromEntries(litt.reperes.map((r) => [r.id, r]));
const tousBat = [...parCle.values()];
function batimentProche(x, z, rayon) {
  let best = null, bd = Infinity;
  for (const b of tousBat) {
    const g = b.g;
    let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity;
    for (const p of g) { if (p[0] < mnx) mnx = p[0]; if (p[0] > mxx) mxx = p[0]; if (p[1] < mnz) mnz = p[1]; if (p[1] > mxz) mxz = p[1]; }
    if (x < mnx - rayon || x > mxx + rayon || z < mnz - rayon || z > mxz + rayon) continue;
    const d = dansPoly(g, x, z) ? 0 : distPoly(g, x, z);
    if (d < bd) { bd = d; best = b; }
  }
  return bd <= rayon ? { b: best, d: bd } : null;
}
const r1 = (v) => Math.round(v * 10) / 10;
const lieux = {};
function lieuBatiment(id, repId) {
  const r = rep[repId];
  if (!r || !r.centre) { lieux[id] = { x: null, z: null, source: `repère ${repId} absent de littoral.json`, emprise: null, hauteur: null, cleabs: null, trouve: false }; return; }
  const m = batimentProche(r.centre[0], r.centre[1], 40);
  if (!m) {
    lieux[id] = { x: r1(r.centre[0]), z: r1(r.centre[1]), source: `repère ${repId} de littoral.json (OSM) ; aucun bâtiment BD TOPO à moins de 40 m`, emprise: null, hauteur: null, cleabs: null, trouve: true };
    return;
  }
  let ring = simplifierAnneau(m.b.g, 0.7);
  if (airePoly(ring) < 0) ring.reverse();
  const c = centroide(ring);
  const h = typeof m.b.h === 'number' && m.b.h > 0 ? m.b.h : null;
  lieux[id] = { x: r1(c[0]), z: r1(c[1]), source: `repère ${repId} de littoral.json (OSM) + emprise BD TOPO ${m.d === 0 ? 'contenant le point' : 'à ' + r1(m.d) + ' m du point'} (${m.b.n || '?'}, ${m.b.u || '?'})`, emprise: ring.map((p) => [r1(p[0]), r1(p[1])]), hauteur: h, cleabs: m.b.c, trouve: true };
}
lieuBatiment('basilique', 'basilique-saint-raphael');
lieuBatiment('tour-carree', 'tour-carree');
lieuBatiment('tour-ile-d-or', 'tour-ile-d-or');
lieuBatiment('semaphore', 'semaphore-dramont');
lieuBatiment('casino', 'casino-saint-raphael');

async function grandeRoue() {
  const bb = '43.405,6.745,43.440,6.800';
  let j = null, echec = null;
  try { j = await opCache('grande-roue', `[out:json][timeout:60];(nwr["name"~"Delayen",i](${bb});nwr["attraction"="big_wheel"](${bb});nwr["name"~"grande roue",i](${bb}););out center tags;`); }
  catch (e) { echec = e.message.slice(0, 100); }
  const centre = (el) => (el.center ? [el.center.lon, el.center.lat] : el.lon != null ? [el.lon, el.lat] : null);
  if (j) {
    const els = (j.elements || []).filter((e) => centre(e));
    const delayen = els.filter((e) => /delayen/i.test(e.tags?.name || ''));
    const roue = els.filter((e) => e.tags?.attraction === 'big_wheel' || /grande roue/i.test(e.tags?.name || ''));
    const aire = delayen.find((e) => e.type !== 'node' && !e.tags?.highway?.match(/^(residential|service|primary|secondary|tertiary|unclassified|living_street)$/) && !e.tags?.building) || delayen.find((e) => e.type !== 'node');
    const choisi = aire || delayen[0];
    if (choisi) {
      const [lo, la] = centre(choisi), [x, z] = local(lo, la);
      return { x: r1(x), z: r1(z), source: `Overpass : OSM ${choisi.type} ${choisi.id} name="${choisi.tags?.name}" (centre) ; ${delayen.length} élément(s) Delayen${roue.length ? ', big_wheel/grande roue OSM : ' + roue.map((e) => e.type + ' ' + e.id).join(', ') : ', pas de big_wheel dans OSM'}`, emprise: null, hauteur: null, cleabs: null, trouve: true };
    }
    if (roue[0]) {
      const [lo, la] = centre(roue[0]), [x, z] = local(lo, la);
      return { x: r1(x), z: r1(z), source: `Overpass : OSM ${roue[0].type} ${roue[0].id} (attraction=big_wheel / grande roue), pas d'élément Delayen`, emprise: null, hauteur: null, cleabs: null, trouve: true };
    }
  }
  // repli Nominatim
  for (const q of ['Esplanade Delayen Saint-Raphaël', 'Delayen Saint-Raphaël Var']) {
    try {
      const b = await demander('https://nominatim.openstreetmap.org/search?format=json&limit=3&countrycodes=fr&viewbox=6.74,43.44,6.80,43.40&bounded=1&q=' + encodeURIComponent(q), {}, 3, 3000);
      const r = JSON.parse(b.toString('utf8'));
      await pause(1500);
      if (r[0]) { const [x, z] = local(+r[0].lon, +r[0].lat); return { x: r1(x), z: r1(z), source: `Nominatim "${q}" -> ${r[0].display_name.slice(0, 80)}`, emprise: null, hauteur: null, cleabs: null, trouve: true }; }
    } catch (e) { echec = (echec || '') + ' nominatim:' + e.message.slice(0, 60); }
  }
  avertissements.push(`grande-roue : non trouvée${j ? ' (Overpass OK mais aucun élément Delayen ni big_wheel dans la zone ; Nominatim vide)' : ' (Overpass a échoué : ' + echec + ')'}`);
  return { x: null, z: null, source: j ? 'introuvable (Overpass : aucun élément Delayen ni big_wheel ; Nominatim vide)' : 'introuvable (Overpass indisponible)', emprise: null, hauteur: null, cleabs: null, trouve: false };
}
lieux['grande-roue'] = await grandeRoue();
const exclus = ['basilique', 'tour-carree', 'tour-ile-d-or', 'semaphore'].map((k) => lieux[k].cleabs).filter(Boolean);
const exclusSet = new Set(exclus);

// ---------- affectation et traitement des bâtiments ----------
const par = Object.fromEntries(villes.map((v) => [v.id, []]));
const idxVille = new Map(villes.map((v, i) => [v.id, i]));
let hors = 0;
for (const b of tousBat) {
  if (exclusSet.has(b.c)) continue;
  const cen = centroide(b.g);
  const dansUnRect = villes.some((v) => dansRect(v.rect, cen[0], cen[1]));
  const sr = surRoute(cen[0], cen[1]);
  let ville;
  if (sr.d <= COULOIR) {
    let bi = 0; for (let i = 1; i < sEtape.length; i++) if (Math.abs(sr.s - sEtape[i]) < Math.abs(sr.s - sEtape[bi])) bi = i;
    ville = villes[bi];
  } else if (dansUnRect) {
    let bd = Infinity; for (const v of villes) { if (!dansRect(v.rect, cen[0], cen[1])) continue; const d = Math.hypot(cen[0] - v.centre[0], cen[1] - v.centre[1]); if (d < bd) { bd = d; ville = v; } }
  } else { hors++; continue; }
  // traitement
  let ring = null, tol = 0.7;
  for (; tol < 6; tol += 0.5) { ring = simplifierAnneau(b.g, tol); if (ring.length <= 255) break; }
  if (ring.length < 3 || ring.length > 255) continue;
  let aire = airePoly(ring);
  if (Math.abs(aire) < 15) continue;
  if (aire < 0) { ring.reverse(); aire = -aire; }
  let h = typeof b.h === 'number' && b.h > 0 ? b.h : (typeof b.e === 'number' && b.e > 0 ? b.e * 3 : 6);
  h = Math.min(120, Math.max(2.5, h));
  const c = centroide(ring);
  const enRect = dansRect(ville.rect, c[0], c[1]);
  let sol = enRect ? alt5(ville, c[0], c[1]) : altBilin(g30, c[0], c[1]);
  sol = Math.max(0, sol);
  let t = 0;
  if (typeof b.t0 === 'number' && typeof b.t1 === 'number') t = Math.min(25, Math.max(0, b.t1 - b.t0));
  if (t < 0.8) t = 0;
  if (t > 0) {
    const ea = Math.abs(airePoly(enveloppe(ring)));
    if (ring.length > 16 || ea <= 0 || aire / ea < 0.85) t = 0;
  }
  let fl = 0;
  if (enRect) for (const p of ring) { const d = dMer(ville, p[0], p[1]); if (d != null && d <= 150) { fl |= 1; break; } }
  if (b.u === 'Commercial et services') fl |= 2;
  if (b.l) fl |= 4;
  par[ville.id].push({ c: b.c, ring, h, sol, t, fl, cen: c });
}
log(`bâtiments hors couloir et hors rect ignorés : ${hors}`);

// ---------- écriture des .bati.bin ----------
function ecrireBin(fichier, L) {
  const nb = L.length, npts = L.reduce((s, b) => s + b.ring.length, 0);
  let ox = Infinity, oz = Infinity, mx = -Infinity, mz = -Infinity;
  for (const b of L) for (const p of b.ring) { ox = Math.min(ox, p[0]); oz = Math.min(oz, p[1]); mx = Math.max(mx, p[0]); mz = Math.max(mz, p[1]); }
  if (!nb) { ox = 0; oz = 0; mx = 0; mz = 0; }
  if (mx - ox > 16000 || mz - oz > 16000) throw new Error(`${fichier} : étendue ${Math.round(mx - ox)} x ${Math.round(mz - oz)} m > 16 km`);
  ox = Math.floor(ox * 4) / 4; oz = Math.floor(oz * 4) / 4; // multiples de 0,25 m, exactement représentables en f32
  const al = (o, k) => Math.ceil(o / k) * k;
  const oN = 32, oH = al(oN + nb, 2), oS = oH + 2 * nb, oT = oS + 2 * nb, oF = oT + nb, oX = al(oF + nb, 2), oZ = oX + 2 * npts, tot = oZ + 2 * npts;
  const buf = Buffer.alloc(tot);
  buf.writeUInt32LE(0x49544142, 0); buf.writeUInt32LE(1, 4); buf.writeUInt32LE(nb, 8); buf.writeUInt32LE(npts, 12);
  buf.writeFloatLE(ox, 16); buf.writeFloatLE(oz, 20); buf.writeFloatLE(0.25, 24); buf.writeUInt32LE(0, 28);
  let k = 0;
  L.forEach((b, i) => {
    buf[oN + i] = b.ring.length;
    buf.writeUInt16LE(Math.min(65535, Math.round(b.h * 10)), oH + 2 * i);
    buf.writeUInt16LE(Math.min(65535, Math.round(b.sol * 10)), oS + 2 * i);
    buf[oT + i] = Math.min(250, Math.round(b.t * 10));
    buf[oF + i] = b.fl;
    for (const p of b.ring) {
      buf.writeUInt16LE(Math.min(65535, Math.max(0, Math.round((p[0] - ox) / 0.25))), oX + 2 * k);
      buf.writeUInt16LE(Math.min(65535, Math.max(0, Math.round((p[1] - oz) / 0.25))), oZ + 2 * k);
      k++;
    }
  });
  fs.writeFileSync(path.join(OUT, fichier), buf);
  return { nb, npts };
}

const sortie = { version: 1, villes: [], lieux, exclus };
for (const v of villes) {
  const L = par[v.id];
  const { nb, npts } = ecrireBin(v.id + '.bati.bin', L);
  log(`arbres ${v.id}`);
  const arb = await arbres(v);
  sortie.villes.push({
    id: v.id, nom: v.nom, rect: v.rect,
    mnt: { l: N, h: N, cellule: CEL, fichier: `villes/${v.id}.mnt.png` },
    ortho: { l: OW, h: OW, fichier: `villes/${v.id}.ortho.jpg` },
    bati: { fichier: `villes/${v.id}.bati.bin`, nb, npts },
    arbres: arb,
  });
}
fs.writeFileSync(path.join(OUT, 'villes.json'), JSON.stringify(sortie));

// ---------- SOURCES.txt ----------
const src = path.join(SORTIE, 'SOURCES.txt');
let txt = fs.readFileSync(src, 'utf8');
if (!/BD TOPO/.test(txt)) {
  if (!txt.endsWith('\n')) txt += '\n';
  txt += 'Bâtiments (BD TOPO) : IGN, BD TOPO, Licence Ouverte Etalab 2.0\n  https://data.geopf.fr/wfs/ows (couche BDTOPO_V3:batiment, Géoplateforme IGN)\n'
    + 'Photographies aériennes : IGN, BD ORTHO, Licence Ouverte Etalab 2.0\n  https://data.geopf.fr/wms-r/wms (couche ORTHOIMAGERY.ORTHOPHOTOS, Géoplateforme IGN)\n'
    + 'Arbres : © contributeurs OpenStreetMap, ODbL (Overpass, natural=tree)\n';
  fs.writeFileSync(src, txt);
}

// ---------- contrôles ----------
function decoder(fichier) {
  const b = fs.readFileSync(fichier);
  if (b.readUInt32LE(0) !== 0x49544142 || b.readUInt32LE(4) !== 1) throw new Error('en-tête invalide ' + fichier);
  const nb = b.readUInt32LE(8), npts = b.readUInt32LE(12), ox = b.readFloatLE(16), oz = b.readFloatLE(20), ech = b.readFloatLE(24);
  const al = (o, k) => Math.ceil(o / k) * k;
  const oN = 32, oH = al(oN + nb, 2), oS = oH + 2 * nb, oT = oS + 2 * nb, oF = oT + nb, oX = al(oF + nb, 2), oZ = oX + 2 * npts;
  if (oZ + 2 * npts !== b.length) throw new Error(`taille incohérente ${fichier} : ${b.length} vs ${oZ + 2 * npts}`);
  const L = []; let k = 0;
  for (let i = 0; i < nb; i++) {
    const n = b[oN + i], ring = [];
    for (let j = 0; j < n; j++, k++) ring.push([ox + b.readUInt16LE(oX + 2 * k) * ech, oz + b.readUInt16LE(oZ + 2 * k) * ech]);
    L.push({ n, ring, h: b.readUInt16LE(oH + 2 * i) / 10, sol: b.readUInt16LE(oS + 2 * i) / 10, t: b[oT + i] / 10, fl: b[oF + i] });
  }
  return { nb, npts, L, taille: b.length };
}
function dimsJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8 || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return null;
  let i = 2;
  while (i < b.length - 9) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
const ko = (f) => Math.round(fs.statSync(f).size / 1024);
console.log('\n=== CONTRÔLES ===');
console.log('ville | rect x0,z0 | ortho Ko (dim) | mnt Ko | bati Ko | nb | npts | hmax | %mer | %toit | arbres | mer MNT %');
for (const v of villes) {
  const d = decoder(path.join(OUT, v.id + '.bati.bin'));
  const fm = d.L.filter((b) => b.fl & 1).length, toit = d.L.filter((b) => b.t > 0).length;
  const hm = d.L.reduce((m, b) => Math.max(m, b.h), 0);
  const oj = path.join(OUT, v.id + '.ortho.jpg');
  const dim = dimsJpeg(fs.readFileSync(oj));
  const mer = 100 * v.h5.filter((h) => h <= 0.05).length / v.h5.length;
  const sv = sortie.villes.find((s) => s.id === v.id);
  console.log(`${v.id} | ${v.rect.x0},${v.rect.z0} | ${ko(oj)} (${dim ? dim.join('x') : 'JPEG INVALIDE'}) | ${ko(path.join(OUT, v.id + '.mnt.png'))} | ${Math.round(d.taille / 1024)} | ${d.nb} | ${d.npts} | ${hm.toFixed(1)} | ${(100 * fm / Math.max(1, d.nb)).toFixed(1)} | ${(100 * toit / Math.max(1, d.nb)).toFixed(1)} | ${sv.arbres.length}/${v.nArbresOsm ?? '?'} | ${mer.toFixed(1)}`);
  // coupure MNT : lignes/colonnes entièrement nulles ou saut de plus de 25 m entre pixels voisins sur terre
  let ligNulles = 0, colNulles = 0, sauts = 0;
  for (let j = 0; j < N; j++) { let s = 0; for (let i = 0; i < N; i++) s += v.h5[j * N + i]; if (s === 0) ligNulles++; }
  for (let i = 0; i < N; i++) { let s = 0; for (let j = 0; j < N; j++) s += v.h5[j * N + i]; if (s === 0) colNulles++; }
  for (let j = 0; j < N; j++) for (let i = 1; i < N; i++) { const a = v.h5[j * N + i - 1], c = v.h5[j * N + i]; if (a > 1 && c > 1 && Math.abs(a - c) > 25) sauts++; }
  for (let j = 1; j < N; j++) for (let i = 0; i < N; i++) { const a = v.h5[(j - 1) * N + i], c = v.h5[j * N + i]; if (a > 1 && c > 1 && Math.abs(a - c) > 25) sauts++; }
  let ec = 0, ne = 0;
  for (let j = 0; j < N; j += 10) for (let i = 0; i < N; i += 10) { const x = v.rect.x0 + (i + .5) * CEL, z = v.rect.z1 - (j + .5) * CEL; ec += Math.abs(v.h5[j * N + i] - altBilin(g30, x, z)); ne++; }
  console.log(`   MNT : lignes nulles ${ligNulles}, colonnes nulles ${colNulles}, sauts >25 m entre voisins ${sauts}, écart moyen au MNT 30 m ${(ec / ne).toFixed(2)} m`);
  v.d = d;
}
let tot = 0; for (const f of fs.readdirSync(OUT)) tot += fs.statSync(path.join(OUT, f)).size;
console.log(`Poids total dossier villes/ : ${(tot / 1048576).toFixed(2)} Mo`);

// bâtiment connu : casino
{
  const cas = lieux.casino, sr = villes.find((v) => v.id === 'saint-raphael');
  if (cas.trouve && cas.emprise) {
    const proche = sr.d.L.map((b) => ({ b, d: Math.hypot(centroide(b.ring)[0] - cas.x, centroide(b.ring)[1] - cas.z) })).sort((a, b) => a.d - b.d)[0];
    const c = centroide(proche.b.ring);
    console.log(`Casino : lieu (${cas.x},${cas.z}) h=${cas.hauteur} ; décodé : centre (${r1(c[0])},${r1(c[1])}) à ${r1(proche.d)} m, h=${proche.b.h} m, sol=${proche.b.sol} m, n=${proche.b.n}, dans rect=${dansRect(sr.rect, c[0], c[1])}`);
  } else console.log('Casino : emprise BD TOPO non trouvée');
  // tous les bâtiments décodés d'une ville dans le rect ou le couloir : hauteurs/sols plausibles
  for (const v of villes) {
    const bad = v.d.L.filter((b) => b.sol > 700 || b.h > 120 || b.h < 2.5).length;
    const dehors = v.d.L.filter((b) => { const c = centroide(b.ring); return !dansRect(v.rect, c[0], c[1]) && surRoute(c[0], c[1]).d > COULOIR + 5; }).length;
    const solmoy = v.d.L.reduce((s, b) => s + b.sol, 0) / Math.max(1, v.d.nb);
    console.log(`${v.id} : bâtiments aberrants ${bad}, hors rect et hors couloir ${dehors}, sol moyen ${solmoy.toFixed(1)} m`);
  }
}
// mer / lions / île d'Or
{
  const sr = villes.find((v) => v.id === 'saint-raphael');
  const merPct = 100 * sr.h5.filter((h) => h === 0).length / sr.h5.length;
  console.log(`saint-raphael.mnt : ${merPct.toFixed(1)} % de pixels à 0`);
  const test = (nom, v, p) => {
    const x = p[0], z = p[1];
    if (!dansRect(v.rect, x, z)) { console.log(`${nom} : hors rect de ${v.id} ; MNT 30 m = ${altBilin(g30, x, z).toFixed(2)} m`); return; }
    let mx = 0, c = alt5(v, x, z);
    for (let dx = -10; dx <= 10; dx += 5) for (let dz = -10; dz <= 10; dz += 5) mx = Math.max(mx, alt5(v, x + dx, z + dz) ?? 0);
    console.log(`${nom} : MNT 5 m centre ${c.toFixed(2)} m, max à 10 m ${mx.toFixed(2)} m`);
  };
  test('lion-de-mer', sr, rep['lion-de-mer'].centre);
  test('lion-de-terre', sr, rep['lion-de-terre'].centre);
  test('ile-d-or', villes.find((v) => v.id === 'le-dramont'), rep['ile-d-or'].centre);
}
console.log('\n=== LIEUX ===');
for (const [k, l] of Object.entries(lieux)) console.log(`${k} : trouve=${l.trouve} (${l.x},${l.z}) h=${l.hauteur} cleabs=${l.cleabs} emprise=${l.emprise ? l.emprise.length + ' pts' : 'null'}\n   ${l.source}`);
console.log('exclus :', exclus.join(', '));
console.log('\n=== AVERTISSEMENTS ===');
console.log(avertissements.length ? avertissements.join('\n') : 'aucun');
