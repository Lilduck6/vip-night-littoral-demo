// Altitudes IGN RGE ALTI (WMS Géoplateforme) -> cache/alt30.f32 (Float32 LE, W*H, ligne 0 = nord, cellules 30 m).
// Tuiles de 330x330 cellules (990x990 px à 10 m), moyenne 3x3. Relançable : réutilise cache/alt_*.f32.
import fs from 'node:fs';
import path from 'node:path';
import { CACHE, CELLULE, W, H, XMIN, YMAX, demander } from './zone.mjs';

const T = 330, K = 3, PX = T * K; // cellules par tuile, sous-pixels par cellule (10 m)

async function tuile(c0, r0, nc, nr) {
  const f = path.join(CACHE, `alt_${c0}_${r0}.f32`);
  if (fs.existsSync(f) && fs.statSync(f).size === nc * nr * K * K * 4) return fs.readFileSync(f);
  const xa = XMIN + c0 * CELLULE, xb = xa + nc * CELLULE;
  const yb = YMAX - r0 * CELLULE, ya = yb - nr * CELLULE;
  const w = nc * K, h = nr * K;
  const url = `https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE&STYLES=&FORMAT=${encodeURIComponent('image/x-bil;bits=32')}&CRS=EPSG:2154&BBOX=${xa},${ya},${xb},${yb}&WIDTH=${w}&HEIGHT=${h}`;
  const b = await demander(url);
  if (b.length !== w * h * 4) throw new Error(`tuile ${c0},${r0} : ${b.length} octets, attendu ${w * h * 4} : ${b.subarray(0, 200).toString('latin1')}`);
  fs.writeFileSync(f, b);
  return b;
}

const out = new Float32Array(W * H);
let n = 0, tot = Math.ceil(W / T) * Math.ceil(H / T);
for (let r0 = 0; r0 < H; r0 += T) for (let c0 = 0; c0 < W; c0 += T) {
  const nc = Math.min(T, W - c0), nr = Math.min(T, H - r0);
  const b = await tuile(c0, r0, nc, nr);
  const v = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); // LE (x86)
  const w = nc * K;
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    let s = 0;
    for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) {
      let h = v[(r * K + j) * w + c * K + i];
      if (!Number.isFinite(h) || h < -100) h = 0;
      s += h;
    }
    out[(r0 + r) * W + c0 + c] = s / (K * K);
  }
  console.log(`tuile ${++n}/${tot} ok`);
}
fs.writeFileSync(path.join(CACHE, 'alt30.f32'), Buffer.from(out.buffer));
let mx = 0, mer = 0; for (const h of out) { if (h > mx) mx = h; if (h === 0) mer++; }
console.log(`alt30.f32 ${W}x${H}, max ${mx.toFixed(1)} m, ${(100 * mer / out.length).toFixed(1)} % à 0`);
