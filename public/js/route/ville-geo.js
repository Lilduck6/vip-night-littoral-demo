// Prépare une ville hors du fil principal : relief fin à 5 m (route creusée), photo aérienne décodée,
// géométrie des bâtiments par tuiles, emplacements des palmiers, des pins et des bateaux.
// Aucune dépendance au DOM en mode worker ; toile() retombe sur un <canvas> si OffscreenCanvas manque.

const TUILE = 500;                // côté des tuiles de bâtiments (m) : la scène ne dessine que les proches
const PROFONDEUR_JUPE = 4;        // les murs descendent sous le sol : le relief fin peut varier de quelques mètres
export const STRIDE_BATI = 32;    // pos3 f32 (0), normale+toit i8×4 (12), u, v, graine, méta f32 (16)
export const STRIDE_INST = 24;    // x, y, z, échelle, lacet, graine

const borne = (x, a, b) => Math.min(b, Math.max(a, x));
const lisseP = (a, b, x) => { const t = borne((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const alea = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

function toile(l, h) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(l, h);
  return Object.assign(document.createElement('canvas'), { width: l, height: h });
}

async function lireImage(url, options = {}) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} : ${r.status}`);
  const blob = await r.blob();
  return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...options });
}

function pixels(image, l, h) {
  const ctx = toile(l, h).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, l, h);
  return ctx.getImageData(0, 0, l, h).data;
}

/* ---------- relief fin ---------- */
async function lireRelief(base, ville, route) {
  const { l: L, h: H, cellule: cell, fichier } = ville.mnt;
  const img = await lireImage(base + fichier);
  const px = pixels(img, L, H);
  img.close?.();
  const hauteurs = new Float32Array(L * H);
  const k = 700 / 65535;
  for (let i = 0, n = L * H; i < n; i++) hauteurs[i] = ((px[i * 4] << 8) | px[i * 4 + 1]) * k;
  creuser(hauteurs, L, H, cell, ville.rect, route);
  return { hauteurs, L, H, cell, ecume: masqueEcume(hauteurs, L, H, cell) };
}

/** Distance chanfreinée (m) à l'ensemble des pixels marqués. */
function distanceA(marque, L, H, cell) {
  const d = new Float32Array(L * H).fill(1e9);
  for (let i = 0, n = L * H; i < n; i++) if (marque[i]) d[i] = 0;
  const diag = cell * Math.SQRT2;
  for (let j = 0; j < H; j++) for (let i = 0; i < L; i++) {
    const o = j * L + i;
    if (i) d[o] = Math.min(d[o], d[o - 1] + cell);
    if (j) { d[o] = Math.min(d[o], d[o - L] + cell); if (i) d[o] = Math.min(d[o], d[o - L - 1] + diag); if (i < L - 1) d[o] = Math.min(d[o], d[o - L + 1] + diag); }
  }
  for (let j = H - 1; j >= 0; j--) for (let i = L - 1; i >= 0; i--) {
    const o = j * L + i;
    if (i < L - 1) d[o] = Math.min(d[o], d[o + 1] + cell);
    if (j < H - 1) { d[o] = Math.min(d[o], d[o + L] + cell); if (i < L - 1) d[o] = Math.min(d[o], d[o + L + 1] + diag); if (i) d[o] = Math.min(d[o], d[o + L - 1] + diag); }
  }
  return d;
}

/** Écume permise (0..1) : à moins de 30 m d'une mer ouverte d'au moins 300 m de large (ni étang, ni rivière). */
function masqueEcume(h, L, H, cell) {
  const n = L * H, terre = new Uint8Array(n), large = new Uint8Array(n);
  for (let i = 0; i < n; i++) terre[i] = h[i] >= 0.04 ? 1 : 0;
  const dTerre = distanceA(terre, L, H, cell);
  for (let i = 0; i < n; i++) large[i] = dTerre[i] > 150 ? 1 : 0;
  const dLarge = distanceA(large, L, H, cell);
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) e[i] = 1 - lisseP(150, 190, dLarge[i]);
  return e;
}

/** Taille la route dans le relief à 5 m, plus nettement que dans la grille de 30 m. */
function creuser(h, L, H, cell, rect, route) {
  const R = 22;
  const dmin = new Float32Array(L * H).fill(1e9);
  const cible = new Float32Array(L * H);
  for (let p = 0; p < route.n; p++) {
    const x = route.x[p], z = route.z[p], a = route.alt[p];
    if (x < rect.x0 - R || x > rect.x1 + R || z < rect.z0 - R || z > rect.z1 + R) continue;
    const i0 = Math.max(0, Math.floor((x - R - rect.x0) / cell)), i1 = Math.min(L - 1, Math.floor((x + R - rect.x0) / cell));
    const j0 = Math.max(0, Math.floor((rect.z1 - z - R) / cell)), j1 = Math.min(H - 1, Math.floor((rect.z1 - z + R) / cell));
    for (let j = j0; j <= j1; j++) {
      const dz = rect.z1 - (j + 0.5) * cell - z;
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(rect.x0 + (i + 0.5) * cell - x, dz);
        const idx = j * L + i;
        if (d < dmin[idx]) { dmin[idx] = d; cible[idx] = a - 0.4; }
      }
    }
  }
  for (let idx = 0, n = L * H; idx < n; idx++) {
    const d = dmin[idx];
    if (d >= R) continue;
    const c = cible[idx], v = h[idx];
    if (v > c) h[idx] = v + (c - v) * (1 - lisseP(8, R, d));
    else if (v > 0.3 && d < 12) h[idx] = v + (c - v) * (1 - lisseP(6, 12, d));
  }
}

function altitudeFine(rel, rect) {
  const { hauteurs, L, H, cell } = rel;
  return (x, z) => {
    const gx = (x - rect.x0) / cell - 0.5, gy = (rect.z1 - z) / cell - 0.5;
    if (gx < 0 || gy < 0 || gx > L - 1 || gy > H - 1) return -1;
    const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
    const a = hauteurs[j * L + i], b = hauteurs[j * L + Math.min(L - 1, i + 1)];
    const c = hauteurs[Math.min(H - 1, j + 1) * L + i], d = hauteurs[Math.min(H - 1, j + 1) * L + Math.min(L - 1, i + 1)];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
}

/* ---------- bâtiments ---------- */
function lireBati(buf) {
  const v = new DataView(buf);
  if (v.getUint32(0, true) !== 0x49544142) throw new Error('bâtiments : format inconnu');
  const nb = v.getUint32(8, true), npts = v.getUint32(12, true);
  const ox = v.getFloat32(16, true), oz = v.getFloat32(20, true), ech = v.getFloat32(24, true);
  let o = 32;
  const lire = (Type, n) => {
    o = Math.ceil(o / Type.BYTES_PER_ELEMENT) * Type.BYTES_PER_ELEMENT;
    const t = new Type(buf, o, n);
    o += n * Type.BYTES_PER_ELEMENT;
    return t;
  };
  const n = lire(Uint8Array, nb);
  const hauteur = lire(Uint16Array, nb);
  const sol = lire(Uint16Array, nb);
  const toit = lire(Uint8Array, nb);
  const drapeaux = lire(Uint8Array, nb);
  const x = lire(Uint16Array, npts);
  const z = lire(Uint16Array, npts);
  return { nb, npts, ox, oz, ech, n, hauteur, sol, toit, drapeaux, x, z };
}

/** Découpe en oreilles d'un polygone simple (coordonnées xs/zs, orientation normalisée par `sens`). */
function oreilles(xs, zs, debut, n, sens, sortie) {
  const reste = [];
  for (let i = 0; i < n; i++) reste.push(i);
  const croix = (a, b, c) => ((xs[b] - xs[a]) * (zs[c] - zs[a]) - (zs[b] - zs[a]) * (xs[c] - xs[a])) * sens;
  let garde = n * n + 8;
  while (reste.length > 3 && garde-- > 0) {
    let coupe = false;
    for (let i = 0; i < reste.length; i++) {
      const p = reste[(i + reste.length - 1) % reste.length], c = reste[i], s = reste[(i + 1) % reste.length];
      if (croix(p, c, s) <= 1e-6) continue;
      let dedans = false;
      for (const q of reste) {
        if (q === p || q === c || q === s) continue;
        if (croix(p, c, q) >= 0 && croix(c, s, q) >= 0 && croix(s, p, q) >= 0) { dedans = true; break; }
      }
      if (dedans) continue;
      sortie.push(debut + p, debut + c, debut + s);
      reste.splice(i, 1);
      coupe = true;
      break;
    }
    if (!coupe) break;
  }
  if (reste.length === 3) sortie.push(debut + reste[0], debut + reste[1], debut + reste[2]);
  else for (let i = 1; i < reste.length - 1; i++) sortie.push(debut + reste[0], debut + reste[i], debut + reste[i + 1]);
}

function geometrieBati(bin) {
  const { nb, n, hauteur, sol, toit, drapeaux, ox, oz, ech } = bin;
  // début de chaque bâtiment dans x/z, centre et tuile
  const debut = new Uint32Array(nb);
  const cx = new Float32Array(nb), cz = new Float32Array(nb);
  for (let b = 0, o = 0; b < nb; o += n[b], b++) {
    debut[b] = o;
    let sx = 0, sz = 0;
    for (let i = 0; i < n[b]; i++) { sx += bin.x[o + i]; sz += bin.z[o + i]; }
    cx[b] = ox + (sx / n[b]) * ech; cz[b] = oz + (sz / n[b]) * ech;
  }
  const tuiles = new Map();
  for (let b = 0; b < nb; b++) {
    const k = `${Math.floor(cx[b] / TUILE)},${Math.floor(cz[b] / TUILE)}`;
    if (!tuiles.has(k)) tuiles.set(k, []);
    tuiles.get(k).push(b);
  }
  // comptage pour allouer d'un coup
  let nv = 0;
  for (let b = 0; b < nb; b++) nv += n[b] * 4 + (toit[b] ? n[b] * 3 : n[b]);
  const buf = new ArrayBuffer(nv * STRIDE_BATI);
  const f = new Float32Array(buf), oct = new Int8Array(buf);
  const indices = [];
  const plages = [];
  let v = 0;
  const ecrire = (x, y, z, nx, ny, nz, estToit, a, b, graine, meta) => {
    const o = v * 8, oo = v * STRIDE_BATI + 12;
    f[o] = x; f[o + 1] = y; f[o + 2] = z;
    oct[oo] = nx * 127; oct[oo + 1] = ny * 127; oct[oo + 2] = nz * 127; oct[oo + 3] = estToit ? 127 : 0;
    f[o + 4] = a; f[o + 5] = b; f[o + 6] = graine; f[o + 7] = meta;
    return v++;
  };
  const xs = new Float32Array(256), zs = new Float32Array(256);
  for (const [cle, liste] of tuiles) {
    const off = indices.length;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, ymax = 0;
    for (const b of liste) {
      const m = n[b], d = debut[b];
      const s0 = sol[b] / 10, h = hauteur[b] / 10, t = toit[b] / 10;
      const yBas = s0 - PROFONDEUR_JUPE, yHaut = s0 + h;
      const graine = alea(b + cx[b]);
      const meta = drapeaux[b] + 16 * Math.round(h);
      let aire = 0;
      for (let i = 0; i < m; i++) { xs[i] = ox + bin.x[d + i] * ech; zs[i] = oz + bin.z[d + i] * ech; }
      for (let i = 0; i < m; i++) { const j = (i + 1) % m; aire += xs[i] * zs[j] - xs[j] * zs[i]; }
      const sens = aire >= 0 ? 1 : -1;
      let u = 0;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        const dx = xs[j] - xs[i], dz = zs[j] - zs[i], l = Math.hypot(dx, dz) || 1;
        const nx = (dz / l) * sens, nz = (-dx / l) * sens;
        const a = ecrire(xs[i], yBas, zs[i], nx, 0, nz, false, u, -PROFONDEUR_JUPE, graine, meta);
        ecrire(xs[j], yBas, zs[j], nx, 0, nz, false, u + l, -PROFONDEUR_JUPE, graine, meta);
        ecrire(xs[j], yHaut, zs[j], nx, 0, nz, false, u + l, h, graine, meta);
        ecrire(xs[i], yHaut, zs[i], nx, 0, nz, false, u, h, graine, meta);
        indices.push(a, a + 1, a + 2, a, a + 2, a + 3);
        u += l;
        x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]); z0 = Math.min(z0, zs[i]); z1 = Math.max(z1, zs[i]);
      }
      ymax = Math.max(ymax, yHaut + t);
      if (t > 0) {
        // toit à quatre pans : un éventail depuis le centre, ombré par pan
        for (let i = 0; i < m; i++) {
          const j = (i + 1) % m;
          const ax = xs[i] - cx[b], az = zs[i] - cz[b], bx = xs[j] - cx[b], bz = zs[j] - cz[b];
          // normale du triangle (a, b, sommet)
          let nx = (bz - az) * t * sens;
          let nz = (ax - bx) * t * sens;
          let ny = Math.abs(ax * bz - az * bx) || 1;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;
          const a = ecrire(xs[i], yHaut, zs[i], nx, ny, nz, true, 0, h, graine, meta);
          ecrire(xs[j], yHaut, zs[j], nx, ny, nz, true, 0, h, graine, meta);
          ecrire(cx[b], yHaut + t, cz[b], nx, ny, nz, true, 0, h + t, graine, meta);
          indices.push(a, a + 1, a + 2);
        }
      } else {
        const d0 = v;
        for (let i = 0; i < m; i++) ecrire(xs[i], yHaut, zs[i], 0, 1, 0, true, 0, h, graine, meta);
        oreilles(xs, zs, d0, m, sens, indices);
      }
    }
    plages.push({ cle, off, n: indices.length - off, x0, x1, z0, z1, ymax });
  }
  return { sommets: new Uint8Array(buf, 0, v * STRIDE_BATI), indices: new Uint32Array(indices), plages };
}

/* ---------- végétation et bateaux ---------- */
function instances(liste) {
  const t = new Float32Array(liste.length * 6);
  liste.forEach((e, i) => t.set(e, i * 6));
  return t;
}

function couloir(rect, route, rayon) {
  const G = 50, l = Math.ceil((rect.x1 - rect.x0) / G), h = Math.ceil((rect.z1 - rect.z0) / G);
  const g = new Uint8Array(l * h);
  const r = Math.ceil(rayon / G);
  for (let p = 0; p < route.n; p += 4) {
    const i = Math.floor((route.x[p] - rect.x0) / G), j = Math.floor((route.z[p] - rect.z0) / G);
    if (i < -r || j < -r || i > l + r || j > h + r) continue;
    for (let b = Math.max(0, j - r); b <= Math.min(h - 1, j + r); b++) {
      for (let a = Math.max(0, i - r); a <= Math.min(l - 1, i + r); a++) {
        if ((a - i) ** 2 + (b - j) ** 2 <= r * r) g[b * l + a] = 1;
      }
    }
  }
  return (x, z) => {
    const i = Math.floor((x - rect.x0) / G), j = Math.floor((z - rect.z0) / G);
    return i >= 0 && j >= 0 && i < l && j < h && g[j * l + i] === 1;
  };
}

function distanceRoute(route, x, z, rect) {
  let m = 1e9;
  for (let p = 0; p < route.n; p += 2) {
    const dx = route.x[p] - x;
    if (dx > 40 || dx < -40) continue;
    const d = Math.hypot(dx, route.z[p] - z);
    if (d < m) m = d;
  }
  return m;
}

/** Palmiers le long du front de mer : côté mer de la route, là où l'eau est à moins de 170 m. */
function palmiersDuBord(alt, route, rect, sortie) {
  let dernier = -1e9;
  for (let p = 2; p < route.n - 2; p++) {
    const x = route.x[p], z = route.z[p];
    if (x < rect.x0 || x > rect.x1 || z < rect.z0 || z > rect.z1) continue;
    if (route.lampe[p] < 0.28 || route.s[p] - dernier < 12) continue;
    const tx = route.x[p + 2] - route.x[p - 2], tz = route.z[p + 2] - route.z[p - 2];
    const l = Math.hypot(tx, tz) || 1;
    const rx = tz / l, rz = -tx / l;
    let cote = 0;
    for (const sens of [1, -1]) {
      for (const d of [25, 50, 90, 130, 170]) {
        const h = alt(x + rx * sens * d, z + rz * sens * d);
        if (h >= 0 && h < 0.05) { cote = sens; break; }
      }
      if (cote) break;
    }
    if (!cote) continue;
    dernier = route.s[p];
    const g = alea(p * 1.7);
    const d = 9 + g * 3;
    const px = x + rx * cote * d, pz = z + rz * cote * d;
    const y = alt(px, pz);
    if (y < 0.2) continue;
    sortie.push([px, y - 0.3, pz, 9 + alea(p) * 5, alea(p * 3.1) * 6.28, g]);
  }
}

function pinsDesPhotos(photo, l, alt, rect, route, max, sortie) {
  const taille = rect.x1 - rect.x0;
  const proche = couloir(rect, route, 1300);
  const pas = 10;
  let i = 0;
  for (let z = rect.z0; z < rect.z1 && sortie.length < max; z += pas) {
    for (let x = rect.x0; x < rect.x1 && sortie.length < max; x += pas) {
      i++;
      const g = alea(i * 0.73);
      if (g > 0.62) continue;
      const px = x + alea(i * 1.3) * pas, pz = z + alea(i * 2.1) * pas;
      if (!proche(px, pz)) continue;
      const u = Math.floor(((px - rect.x0) / taille) * l), v = Math.floor(((rect.z1 - pz) / taille) * l);
      const o = (Math.min(l - 1, v) * l + Math.min(l - 1, u)) * 4;
      const R = photo[o], V = photo[o + 1], B = photo[o + 2];
      const lum = (R + V + B) / 3;
      if (!(V > R * 1.01 && V > B * 1.05 && lum > 18 && lum < 125)) continue;
      const y = alt(px, pz);
      if (y < 1.5) continue;
      sortie.push([px, y - 0.3, pz, 6.5 + alea(i * 3.7) * 5, alea(i * 5.3) * 6.28, g]);
    }
  }
}

/** Bateaux à couple le long des pontons (digues de type « pier »), là où l'eau est présente. */
function bateauxDesPontons(digues, alt, rect, sortie) {
  const entre = (p) => p[0] > rect.x0 && p[0] < rect.x1 && p[1] > rect.z0 && p[1] < rect.z1;
  let k = 0;
  for (const d of digues) {
    if (d.type !== 'pier' || !d.pts || d.pts.length < 2 || !entre(d.pts[0])) continue;
    for (let i = 0; i < d.pts.length - 1; i++) {
      const a = d.pts[i], b = d.pts[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
      if (l < 6) continue;
      const tx = dx / l, tz = dz / l, rx = tz, rz = -tx;
      for (let s = 3; s < l - 2; s += 5.2) {
        for (const c of [1, -1]) {
          k++;
          if (alea(k * 0.91) > 0.82) continue;
          const lg = 6 + alea(k * 1.9) * 5;
          const px = a[0] + tx * s + rx * c * (lg / 2 + 1.6), pz = a[1] + tz * s + rz * c * (lg / 2 + 1.6);
          const h = alt(px, pz);
          if (h < 0 || h > 0.25) continue;
          sortie.push([px, 0, pz, lg, Math.atan2(rx * c, rz * c) - Math.PI / 2, alea(k * 2.3)]);
        }
      }
    }
  }
}

/* ---------- point d'entrée ---------- */
export async function preparerVille({ base, ville, route, digues, mobile }) {
  const relief = await lireRelief(base, ville, route);
  const alt = altitudeFine(relief, ville.rect);
  const photoL = 750;
  const ortho = await lireImage(base + ville.ortho.fichier, mobile ? { resizeWidth: 1536, resizeHeight: 1536, resizeQuality: 'high' } : {});
  const photo = pixels(ortho, photoL, photoL);
  const binaire = await fetch(base + ville.bati.fichier).then((r) => { if (!r.ok) throw new Error(ville.bati.fichier); return r.arrayBuffer(); });
  const bati = geometrieBati(lireBati(binaire));

  const palmiers = [], pins = [], bateaux = [];
  palmiersDuBord(alt, route, ville.rect, palmiers);
  for (const [x, z, k] of ville.arbres || []) {
    const y = alt(x, z);
    if (y < 0.2) continue;
    if (k === 0) palmiers.push([x, y - 0.3, z, 8 + alea(x) * 5, alea(z) * 6.28, alea(x + z)]);
    else pins.push([x, y - 0.3, z, 5.5 + alea(x) * 3, alea(z) * 6.28, alea(x + z)]);
  }
  pinsDesPhotos(photo, photoL, alt, ville.rect, route, mobile ? 1800 : 5000, pins);
  bateauxDesPontons(digues, alt, ville.rect, bateaux);

  const res = {
    relief,
    ortho,
    bati,
    palmiers: instances(palmiers),
    pins: instances(pins),
    bateaux: instances(bateaux),
  };
  const transferts = [relief.hauteurs.buffer, relief.ecume.buffer, ortho, bati.sommets.buffer, bati.indices.buffer, res.palmiers.buffer, res.pins.buffer, res.bateaux.buffer];
  return { res, transferts };
}
