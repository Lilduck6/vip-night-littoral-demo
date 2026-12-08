// Données réelles du littoral : relief (IGN RGE ALTI), lumières et route (OpenStreetMap).
// Cuites par dev/relief/construire.mjs dans public/assets/littoral/. Repère local : x = est, z = nord, mètres.
import { borne, lisse } from './maths.js';

const lisseP = (a, b, x) => lisse(borne((x - a) / (b - a), 0, 1));

/** Charge littoral.json + relief.png et prépare les tableaux utilisés par la scène. */
export async function chargerDonnees(base) {
  const [meta, image] = await Promise.all([
    fetch(`${base}littoral.json`).then((r) => { if (!r.ok) throw new Error('littoral.json'); return r.json(); }),
    fetch(`${base}relief.png`)
      .then((r) => { if (!r.ok) throw new Error('relief.png'); return r.blob(); })
      .then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })),
  ]);
  const donnees = construire(meta, image);
  image.close?.();
  return donnees;
}

function lirePixels(image, L, H) {
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(L, H) : Object.assign(document.createElement('canvas'), { width: L, height: H });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, L, H).data;
}

function construire(meta, image) {
  const g = meta.grille;
  const L = g.largeur, H = g.hauteur, cell = g.cellule;
  if (image.width !== L || image.height !== H) throw new Error('relief.png : dimensions inattendues');
  const px = lirePixels(image, L, H);
  const hauteurs = new Float32Array(L * H);
  const lumieres = new Uint8Array(L * H);
  const k = g.hmax / 65535;
  for (let i = 0, n = L * H; i < n; i++) {
    hauteurs[i] = ((px[i * 4] << 8) | px[i * 4 + 1]) * k;
    lumieres[i] = px[i * 4 + 2];
  }

  const route = preparerRoute(meta, lumieres, L, H, cell);
  creuser(hauteurs, L, H, cell, route);
  // même interpolation lissée que le vertex shader du terrain
  const texel = (i, j) => hauteurs[(H - 1 - borne(j, 0, H - 1)) * L + borne(i, 0, L - 1)];
  const altitudeA = (x, z) => {
    const gx = x / cell - 0.5, gz = z / cell - 0.5;
    const i = Math.floor(gx), j = Math.floor(gz);
    const fx = lisse(gx - i), fz = lisse(gz - j);
    const a = texel(i, j) * (1 - fx) + texel(i + 1, j) * fx;
    const b = texel(i, j + 1) * (1 - fx) + texel(i + 1, j + 1) * fx;
    return a * (1 - fz) + b * fz;
  };
  return { meta, L, H, cell, hmax: g.hmax, hauteurs, lumieres, route, altitudeA, reperes: meta.reperes || [], digues: meta.digues || [], rails: meta.rails || [] };
}

/** Lumière (0..1) à (x, z), bilinéaire. */
function lumiereA(lumieres, L, H, cell, x, z) {
  const gx = x / cell - 0.5, gz = z / cell - 0.5;
  const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
  const t = (a, b) => {
    const ca = borne(a, 0, L - 1), cb = borne(b, 0, H - 1);
    return lumieres[(H - 1 - cb) * L + ca] / 255;
  };
  return (t(i, j) * (1 - fx) + t(i + 1, j) * fx) * (1 - fz) + (t(i, j + 1) * (1 - fx) + t(i + 1, j + 1) * fx) * fz;
}

function preparerRoute(meta, lumieres, L, H, cell) {
  const pts = meta.route.pts;
  const n = pts.length;
  const x = new Float32Array(n), z = new Float32Array(n), alt = new Float32Array(n), s = new Float32Array(n);
  const lampe = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = pts[i][0]; z[i] = pts[i][1]; alt[i] = pts[i][2];
    if (i) s[i] = s[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
  }
  for (let i = 0; i < n; i++) lampe[i] = lumiereA(lumieres, L, H, cell, x[i], z[i]);
  // lissage de la présence d'éclairage (≈ 120 m) : des lampadaires par tronçons, pas au hasard
  const lis = new Float32Array(n);
  const fen = 8;
  for (let i = 0; i < n; i++) {
    let a = 0, c = 0;
    for (let j = Math.max(0, i - fen); j <= Math.min(n - 1, i + fen); j++) { a += lampe[j]; c++; }
    lis[i] = a / c;
  }

  const index = (d) => {            // indice du dernier point dont s <= d
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m] <= d) lo = m; else hi = m - 1; }
    return lo;
  };
  const position = (d) => {
    d = borne(d, 0, s[n - 1]);
    const i = Math.min(n - 2, index(d));
    const t = (d - s[i]) / Math.max(1e-6, s[i + 1] - s[i]);
    return [x[i] + (x[i + 1] - x[i]) * t, z[i] + (z[i + 1] - z[i]) * t, alt[i] + (alt[i + 1] - alt[i]) * t];
  };
  const cap = (d) => {              // tangente lissée : de 25 m derrière à 80 m devant
    const a = position(d - 25), b = position(d + 80);
    return Math.atan2(b[0] - a[0], b[1] - a[1]);
  };
  const etapes = (meta.etapes || []).map((e) => ({ id: e.id, nom: e.nom, s: e.s }));
  return { n, x, z, alt, s, lampe: lis, longueur: s[n - 1], position, cap, etapes, pas: meta.route.pas };
}

/**
 * Taille la route dans le relief : le MNT à 30 m ne connaît pas la chaussée, et le terrain
 * recouvrirait la route (ou la caméra). On abaisse le terrain près de la route, lissé jusqu'à 50 m.
 */
function creuser(h, L, H, cell, route) {
  const R = 50;
  const dmin = new Float32Array(L * H).fill(1e9);
  const cible = new Float32Array(L * H);
  for (let p = 0; p < route.n; p++) {
    const x = route.x[p], z = route.z[p], a = route.alt[p];
    const i0 = Math.max(0, Math.floor((x - R) / cell)), i1 = Math.min(L - 1, Math.floor((x + R) / cell));
    const j0 = Math.max(0, Math.floor((z - R) / cell)), j1 = Math.min(H - 1, Math.floor((z + R) / cell));
    for (let j = j0; j <= j1; j++) {
      const dz = (j + 0.5) * cell - z;
      for (let i = i0; i <= i1; i++) {
        const dx = (i + 0.5) * cell - x;
        const d = Math.hypot(dx, dz);
        const idx = (H - 1 - j) * L + i;
        if (d < dmin[idx]) { dmin[idx] = d; cible[idx] = a - 0.5; }
      }
    }
  }
  for (let idx = 0, n = L * H; idx < n; idx++) {
    const d = dmin[idx];
    if (d >= R) continue;
    const c = cible[idx], v = h[idx];
    if (v > c) h[idx] = v + (c - v) * (1 - lisseP(10, R, d));
    else if (v > 0.3 && d < 15) h[idx] = v + (c - v) * (1 - lisseP(6, 15, d));
  }
}
