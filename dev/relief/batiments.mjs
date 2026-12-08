// Lumières nocturnes : bâtiments OSM (centres) -> cache/bat30.u8 (Uint8Array W*H, ligne 0 = nord).
// Étape réseau relançable (cache/bat_<i>_<j>.json par tuile de 0,04°, tuiles 100 % mer ignorées).
import fs from 'node:fs';
import path from 'node:path';
import { CACHE, CELLULE, W, H, LON0, LON1, LAT0, LAT1, local, chargerAltitudes } from './zone.mjs';
import { overpass } from './overpass.mjs';

const PAS = 0.04, K = 0.22; // densité : 255*(1-exp(-K*n)), n = nb de bâtiments (après flou)

const g = chargerAltitudes();
function terre(lon0, lat0, lon1, lat1) { // la tuile touche-t-elle une cellule d'altitude > 0 ?
  const a = [local(lon0, lat0), local(lon1, lat0), local(lon0, lat1), local(lon1, lat1)];
  const c0 = Math.max(0, Math.floor(Math.min(...a.map((p) => p[0])) / CELLULE)), c1 = Math.min(W - 1, Math.floor(Math.max(...a.map((p) => p[0])) / CELLULE));
  const r0 = Math.max(0, H - 1 - Math.floor(Math.max(...a.map((p) => p[1])) / CELLULE)), r1 = Math.min(H - 1, H - 1 - Math.floor(Math.min(...a.map((p) => p[1])) / CELLULE));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (g[r * W + c] > 0) return true;
  return false;
}

const compte = new Float32Array(W * H);
let tuiles = 0, vides = 0, total = 0;
for (let la = LAT0; la < LAT1 - 1e-9; la += PAS) for (let lo = LON0; lo < LON1 - 1e-9; lo += PAS) {
  const s = +la.toFixed(5), w = +lo.toFixed(5), n = +Math.min(la + PAS, LAT1).toFixed(5), e = +Math.min(lo + PAS, LON1).toFixed(5);
  if (!terre(w, s, e, n)) { vides++; continue; }
  const f = path.join(CACHE, `bat_${w}_${s}.json`);
  let centres;
  if (fs.existsSync(f)) centres = JSON.parse(fs.readFileSync(f, 'utf8'));
  else {
    const j = await overpass(`[out:json][timeout:90];(way["building"](${s},${w},${n},${e}););out center qt;`);
    centres = j.elements.filter((x) => x.center).map((x) => [+x.center.lon.toFixed(6), +x.center.lat.toFixed(6)]);
    fs.writeFileSync(f, JSON.stringify(centres));
    console.log(`tuile ${w},${s} : ${centres.length} bâtiments`);
  }
  tuiles++;
  for (const [lon, lat] of centres) {
    if (lon < w || lon >= e || lat < s || lat >= n) continue; // évite les doublons entre tuiles
    const [x, z] = local(lon, lat);
    const c = Math.floor(x / CELLULE), r = H - 1 - Math.floor(z / CELLULE);
    if (c >= 0 && c < W && r >= 0 && r < H) { compte[r * W + c]++; total++; }
  }
}
// flou 3x3 (moyenne x 9/ somme -> on garde la somme/ 3 pour un léger étalement), puis courbe douce
const flou = new Float32Array(W * H);
for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
  let s = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const rr = r + j, cc = c + i; if (rr < 0 || rr >= H || cc < 0 || cc >= W) continue;
    s += compte[rr * W + cc] * (i === 0 && j === 0 ? 4 : i === 0 || j === 0 ? 2 : 1);
  }
  flou[r * W + c] = s / 16 * 4; // noyau binomial normalisé, x4 pour conserver l'intensité (comptage local)
}
const out = new Uint8Array(W * H);
let nz = 0;
for (let i = 0; i < out.length; i++) {
  if (g[i] <= 0) continue; // mer = 0
  out[i] = Math.round(255 * (1 - Math.exp(-K * flou[i])));
  if (out[i]) nz++;
}
fs.writeFileSync(path.join(CACHE, 'bat30.u8'), out);
console.log(`${tuiles} tuiles terre (${vides} mer ignorées), ${total} bâtiments, ${nz} cellules allumées`);
