// Repères (bâtiments, îles, caps...), digues/jetées et voies ferrées depuis OpenStreetMap (Overpass).
// Requêtes séquentielles, mises en cache (cache/rep_*.json) : digues, rails, géométrie des éléments choisis.
// `node reperes.mjs --explorer` interroge en plus les candidats par nom (aide au choix des identifiants OSM).
// Le choix final se fait par identifiant OSM (CHOIX) : aucune position n'est déduite au jugé.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CACHE, LON0, LON1, LAT0, LAT1, W, H, CELLULE, local, r1 } from './zone.mjs';
import { overpass } from './overpass.mjs';

const BBOX = `${LAT0},${LON0},${LAT1},${LON1}`;

// regex : seulement pour --explorer. osm : élément OSM choisi après exploration ("type/id"), null = non trouvé.
// ring : true si l'emprise (polygone) est exportée (bâtiment, île, rocher, plan d'eau...).
export const DEFS = [
  { id: 'tour-carree', nom: 'Tour Carrée', ville: 'sainte-maxime', type: 'batiment', ring: true, osm: 'way/218511507', regex: 'Tour Carr[ée]e' },
  { id: 'port-sainte-maxime', nom: 'Port de Sainte-Maxime', ville: 'sainte-maxime', type: 'autre', ring: true, osm: 'way/148282061', regex: 'Port (de )?(Sainte|Ste)[- ]Maxime' },
  { id: 'plage-saint-aygulf', nom: 'Plage de Saint-Aygulf (la Galiote)', ville: 'saint-aygulf', type: 'autre', ring: true, osm: 'way/96491287', regex: 'Plage .*(Aygulf|Galiote|Pébrier)' },
  { id: 'pinede-saint-aygulf', nom: 'Pinède de Saint-Aygulf', ville: 'saint-aygulf', type: 'autre', ring: true, osm: null, regex: 'Pin[èe]de' },
  { id: 'port-frejus', nom: 'Port-Fréjus', ville: 'frejus', type: 'autre', ring: true, osm: 'relation/12101780', regex: 'Port[- ]Fr[ée]jus' },
  { id: 'basilique-saint-raphael', nom: 'Basilique Notre-Dame de la Victoire', ville: 'saint-raphael', type: 'batiment', ring: true, osm: 'way/130502248', regex: 'Notre-Dame de la Victoire' },
  { id: 'casino-saint-raphael', nom: 'Casino de Saint-Raphaël', ville: 'saint-raphael', type: 'batiment', ring: true, osm: 'way/130478050', regex: 'Casino' },
  { id: 'vieux-port-saint-raphael', nom: 'Vieux-Port de Saint-Raphaël', ville: 'saint-raphael', type: 'autre', ring: true, osm: 'relation/12101779', regex: 'Port de Saint-Rapha[eë]l|Vieux[- ]Port' },
  { id: 'port-santa-lucia', nom: 'Port de Santa-Lucia', ville: 'saint-raphael', type: 'autre', ring: true, osm: 'relation/12101964', regex: 'Santa[- ]Lucia' },
  { id: 'lion-de-mer', nom: 'Lion de Mer', ville: 'saint-raphael', type: 'rocher', ring: true, osm: 'way/30108446', regex: 'Lion de Mer' },
  { id: 'lion-de-terre', nom: 'Lion de Terre', ville: 'saint-raphael', type: 'rocher', ring: true, osm: 'way/22881280', regex: 'Lion de Terre' },
  { id: 'viaduc-boulouris', nom: 'Viaduc ferroviaire de Boulouris', ville: 'boulouris', type: 'viaduc', ring: false, osm: null, regex: 'Viaduc' },
  { id: 'cap-dramont', nom: 'Cap Dramont', ville: 'le-dramont', type: 'cap', ring: false, osm: 'node/5594936712', regex: 'Cap (du )?Dramont' },
  { id: 'semaphore-dramont', nom: 'Sémaphore du Dramont', ville: 'le-dramont', type: 'semaphore', ring: true, osm: 'way/1066076124', regex: 'S[ée]maphore du Dramont' },
  { id: 'ile-d-or', nom: "Île d'Or", ville: 'le-dramont', type: 'ile', ring: true, osm: 'way/26283224', regex: "[ÎI]le d.Or" },
  { id: 'tour-ile-d-or', nom: "Tour Sarrasine (Île d'Or)", ville: 'le-dramont', type: 'batiment', ring: true, osm: 'way/130488155', regex: 'Sarrasine' },
  { id: 'rocher-saint-barthelemy', nom: 'Rocher de Saint-Barthélemy', ville: 'agay', type: 'pic', ring: false, osm: 'node/631925819', regex: 'Saint-Barth[ée]lemy' },
  { id: 'jetee-gratadis', nom: "Jetée de Gratadis / ponton d'Agay", ville: 'agay', type: 'autre', ring: false, osm: null, regex: 'Gratadis|Ponton' },
  { id: 'rade-agay', nom: "Rade d'Agay (Baie d'Agay)", ville: 'agay', type: 'autre', ring: false, osm: 'node/4324029646', regex: "Rade d.Agay|Baie d.Agay" },
];

async function requete(nom, q) {
  const f = path.join(CACHE, `rep_${nom}_${crypto.createHash('md5').update(q).digest('hex').slice(0, 8)}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  console.log('Overpass :', nom);
  const j = await overpass(q);
  fs.writeFileSync(f, JSON.stringify(j.elements));
  return j.elements;
}

// ---------- géométrie
const ll = (g) => g.map((p) => local(p.lon, p.lat));
function anneau(ways) { // assemble des morceaux (listes de [x,z]) bout à bout, renvoie le plus long anneau/ligne
  const rest = ways.map((w) => w.slice()).filter((w) => w.length > 1);
  const egal = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
  const res = [];
  while (rest.length) {
    let cur = rest.shift(), ok = true;
    while (ok && !egal(cur[0], cur.at(-1))) {
      ok = false;
      for (let i = 0; i < rest.length; i++) {
        const w = rest[i];
        if (egal(cur.at(-1), w[0])) cur = cur.concat(w.slice(1));
        else if (egal(cur.at(-1), w.at(-1))) cur = cur.concat(w.slice(0, -1).reverse());
        else if (egal(cur[0], w.at(-1))) cur = w.slice(0, -1).concat(cur);
        else if (egal(cur[0], w[0])) cur = w.slice(1).reverse().concat(cur);
        else continue;
        rest.splice(i, 1); ok = true; break;
      }
    }
    res.push(cur);
  }
  return res.sort((a, b) => b.length - a.length)[0] || [];
}
function pointsLocaux(el) { // [x,z] d'un élément (ligne ou anneau)
  if (el.type === 'node') return [local(el.lon, el.lat)];
  if (el.type === 'way') return ll((el.geometry || []).filter(Boolean));
  const ext = (el.members || []).filter((m) => m.type === 'way' && m.geometry && m.role !== 'inner').map((m) => ll(m.geometry));
  return anneau(ext);
}
function dp(pts, tol) { // Douglas-Peucker
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const pile = [[0, pts.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop();
    let m = -1, dm = tol;
    const [ax, az] = pts[a], [bx, bz] = pts[b], l = Math.hypot(bx - ax, bz - az);
    for (let i = a + 1; i < b; i++) {
      const d = l < 1e-6 ? Math.hypot(pts[i][0] - ax, pts[i][1] - az) : Math.abs((bx - ax) * (az - pts[i][1]) - (ax - pts[i][0]) * (bz - az)) / l;
      if (d > dm) { dm = d; m = i; }
    }
    if (m >= 0) { keep[m] = 1; pile.push([a, m], [m, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function simplifierMax(pts, max) { let tol = 0.5, r = dp(pts, tol); while (r.length > max) { tol *= 1.3; r = dp(pts, tol); } return r; }
function espacer(pts, pas) { // au plus un point par `pas` mètres (garde les extrémités)
  if (pts.length < 3) return pts;
  const r = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) if (Math.hypot(pts[i][0] - r.at(-1)[0], pts[i][1] - r.at(-1)[1]) >= pas) r.push(pts[i]);
  r.push(pts.at(-1));
  return r;
}
const XM = W * CELLULE, ZM = H * CELLULE;
function decouper(pts) { // retire les points hors zone, découpe en morceaux
  const out = []; let cur = [];
  for (const p of pts) { if (p[0] >= 0 && p[0] < XM && p[1] >= 0 && p[1] < ZM) cur.push(p); else { if (cur.length > 1) out.push(cur); cur = []; } }
  if (cur.length > 1) out.push(cur);
  return out;
}
const arrondi = (pts) => pts.map(([x, z]) => [r1(x), r1(z)]);
function centre(pts, ferme) {
  if (pts.length === 1) return pts[0];
  if (ferme && pts.length > 3) { // centroïde de surface
    let a = 0, cx = 0, cz = 0;
    for (let i = 0; i < pts.length - 1; i++) { const [x0, z0] = pts[i], [x1, z1] = pts[i + 1], c = x0 * z1 - x1 * z0; a += c; cx += (x0 + x1) * c; cz += (z0 + z1) * c; }
    if (Math.abs(a) > 1e-6) return [cx / (3 * a), cz / (3 * a)];
  }
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
}
function hauteur(tags) { const m = /^\s*(\d+(?:[.,]\d+)?)/.exec(tags.height || ''); return m ? +m[1].replace(',', '.') : null; }
const cle = (e) => e.type + '/' + e.id;

export async function reperes({ explorer = false } = {}) {
  if (explorer) { // candidats par nom (aide au choix)
    const noms = await requete('noms', `[out:json][timeout:90];(${DEFS.map((d) => `nwr["name"~"${d.regex.replace(/"/g, '\\"')}",i](${BBOX});`).join('')});out tags center;`);
    for (const d of DEFS) {
      const re = new RegExp(d.regex, 'i'), c = noms.filter((e) => e.tags?.name && re.test(e.tags.name));
      console.log(`## ${d.id} (${c.length}) choix=${d.osm}`);
      for (const e of c.slice(0, 30)) console.log('  ', cle(e), '|', e.tags.name, '|', ['natural', 'place', 'man_made', 'building', 'amenity', 'leisure', 'height'].filter((x) => e.tags[x]).map((x) => `${x}=${e.tags[x]}`).join(' '));
    }
  }
  const digEl = await requete('digues', `[out:json][timeout:90];(way["man_made"~"^(breakwater|pier|groyne)$"](${BBOX}););out tags geom;`);
  const railEl = await requete('rails', `[out:json][timeout:90];(way["railway"="rail"](${BBOX}););out tags geom;`);
  const ids = { node: [], way: [], relation: [] };
  for (const d of DEFS) if (d.osm) { const [t, i] = d.osm.split('/'); ids[t].push(i); }
  const choisis = await requete('choisis', `[out:json][timeout:90];(${['node', 'way', 'relation'].filter((t) => ids[t].length).map((t) => `${t}(id:${ids[t].join(',')});`).join('')});out body geom;`);
  const parCle = new Map(choisis.map((e) => [cle(e), e]));

  const journal = [], res = [];
  for (const d of DEFS) {
    const e = d.osm ? parCle.get(d.osm) : null;
    const base = { id: d.id, nom: d.nom, ville: d.ville, type: d.type };
    if (!e) { res.push({ ...base, centre: null, emprise: null, hauteur: null, trouve: false }); journal.push(`${d.id} : NON TROUVÉ${d.osm ? ' (élément ' + d.osm + ' absent)' : ''}`); continue; }
    const p = pointsLocaux(e);
    const ferme = e.type !== 'node' && p.length > 3 && Math.hypot(p[0][0] - p.at(-1)[0], p[0][1] - p.at(-1)[1]) < 0.5;
    const c = centre(p, ferme);
    const emprise = ferme && d.ring ? arrondi(simplifierMax(p, 40)) : null;
    const h = hauteur(e.tags);
    res.push({ ...base, centre: [r1(c[0]), r1(c[1])], emprise, hauteur: h, trouve: true });
    journal.push(`${d.id} : trouvé (${d.osm} « ${e.tags.name || ''} »${emprise ? ', emprise ' + emprise.length + ' pts' : ''}${h != null ? ', hauteur ' + h + ' m' : ''})`);
  }

  const digues = [];
  for (const e of digEl) for (const m of decouper(pointsLocaux(e))) digues.push({ nom: e.tags.name || '', type: e.tags.man_made, pts: arrondi(espacer(dp(m, 1), 10)) });
  const rails = [];
  for (const e of railEl) {
    const pont = ['yes', 'viaduct'].includes(e.tags.bridge);
    for (const m of decouper(pointsLocaux(e))) rails.push({ pts: arrondi(espacer(dp(m, 1), 10)), pont });
  }
  return { reperes: res, digues, rails, journal };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await reperes({ explorer: process.argv.includes('--explorer') });
  console.log(r.journal.join('\n'));
  console.log(`digues : ${r.digues.length} (${r.digues.filter((d) => d.nom).length} nommées) ; rails : ${r.rails.length} dont ponts ${r.rails.filter((x) => x.pont).length}`);
}
