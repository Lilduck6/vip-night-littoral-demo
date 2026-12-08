// Zone d'étude, grille 30 m, cache et utilitaires réseau partagés.
import { versL93 } from './lambert93.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR = path.dirname(fileURLToPath(import.meta.url));
export const CACHE = path.join(DIR, 'cache');
export const SORTIE = path.join(DIR, '..', '..', 'public', 'assets', 'littoral');
export const UA = 'vip-night-littoral-dev';
export const LON0 = 6.52, LON1 = 7.06, LAT0 = 43.21, LAT1 = 43.53;
export const CELLULE = 30;

// Boîte Lambert-93 alignée sur les axes couvrant la zone, arrondie à 30 m.
const coins = [[LON0, LAT0], [LON1, LAT0], [LON0, LAT1], [LON1, LAT1]].map(([lo, la]) => versL93(lo, la));
export const XMIN = Math.floor(Math.min(...coins.map((c) => c.x)) / CELLULE) * CELLULE;
export const XMAX = Math.ceil(Math.max(...coins.map((c) => c.x)) / CELLULE) * CELLULE;
export const YMIN = Math.floor(Math.min(...coins.map((c) => c.y)) / CELLULE) * CELLULE;
export const YMAX = Math.ceil(Math.max(...coins.map((c) => c.y)) / CELLULE) * CELLULE;
export const W = (XMAX - XMIN) / CELLULE;
export const H = (YMAX - YMIN) / CELLULE;

export const r1 = (v) => Math.round(v * 10) / 10;
// lon/lat -> repère local (x est, z nord), mètres
export function local(lon, lat) {
  const c = versL93(lon, lat);
  return [c.x - XMIN, c.y - YMIN];
}

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(CACHE, { recursive: true });

// fetch avec reprises et attente croissante ; renvoie un Buffer.
export async function demander(url, opts = {}, essais = 5, attente = 3000) {
  let derniere;
  for (let i = 0; i < essais; i++) {
    try {
      const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      derniere = new Error('HTTP ' + r.status + ' ' + url.slice(0, 80));
      if (r.status !== 429 && r.status < 500) throw derniere;
    } catch (e) { derniere = e; if (/HTTP 4(?!29)/.test(e.message)) throw e; }
    await pause(attente * (i + 1));
  }
  throw derniere;
}

// Grille d'altitudes 30 m (Float32Array W*H, ligne 0 = nord) lue depuis le cache.
export function chargerAltitudes() {
  const f = path.join(CACHE, 'alt30.f32');
  if (!fs.existsSync(f)) throw new Error('alt30.f32 absent : lancer telecharger.mjs');
  const b = fs.readFileSync(f);
  return new Float32Array(b.buffer, b.byteOffset, W * H);
}
// altitude bilinéaire (repère local x,z), centre de cellule = (i+0.5)*30
export function altBilin(g, x, z) {
  const fx = x / CELLULE - 0.5, fy = H - z / CELLULE - 0.5; // fy : indice de ligne (0 = nord)
  const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
  const v = (a, b) => g[Math.min(H - 1, Math.max(0, b)) * W + Math.min(W - 1, Math.max(0, a))];
  return (v(i, j) * (1 - tx) + v(i + 1, j) * tx) * (1 - ty) + (v(i, j + 1) * (1 - tx) + v(i + 1, j + 1) * tx) * ty;
}
