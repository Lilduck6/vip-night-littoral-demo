// Géométries du décor : grille polaire du terrain, ruban de la route, solides (digues, repères, mâts), lueurs.
// Tout est construit une fois au chargement des données ; aucun maillage importé.
import { borne } from './maths.js';

export const LARGEUR_ROUTE = 5.2;          // demi-largeur de la plateforme (m) : chaussée + accotements

/** Grille polaire (azimut × distance) : sommets (u, v) ; la scène en fait les positions dans le vertex shader. */
export function grilleTerrain(na, nr) {
  const sommets = new Float32Array((na + 1) * (nr + 1) * 2);
  let o = 0;
  for (let j = 0; j <= nr; j++) {
    for (let i = 0; i <= na; i++) {
      sommets[o++] = (i / na) * 2 - 1;
      sommets[o++] = j / nr;
    }
  }
  const indices = new Uint32Array(na * nr * 6);
  o = 0;
  const l = na + 1;
  for (let j = 0; j < nr; j++) {
    for (let i = 0; i < na; i++) {
      const a = j * l + i, b = a + 1, c = a + l, d = c + 1;
      indices[o++] = a; indices[o++] = c; indices[o++] = b;
      indices[o++] = b; indices[o++] = c; indices[o++] = d;
    }
  }
  return { sommets, indices };
}

/** Ruban de la route : 4 sommets par point (mur gauche, bord gauche, bord droit, mur droit). */
export function ruban(route) {
  const n = route.n;
  const sommets = new Float32Array(n * 4 * 7);
  const indices = new Uint32Array((n - 1) * 3 * 6);
  const HW = LARGEUR_ROUTE;
  let o = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let tx = route.x[b] - route.x[a], tz = route.z[b] - route.z[a];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const rx = tz, rz = -tx;                  // à droite du sens de marche
    const y = route.alt[i] + 0.07;
    const cols = [[-1, 1], [-1, 0], [1, 0], [1, 1]];
    for (const [lat, mur] of cols) {
      sommets[o++] = route.x[i] + rx * lat * HW;
      sommets[o++] = y - mur * 3.0;
      sommets[o++] = route.z[i] + rz * lat * HW;
      sommets[o++] = lat;
      sommets[o++] = route.s[i];
      sommets[o++] = route.lampe[i];
      sommets[o++] = mur;
    }
  }
  o = 0;
  for (let i = 0; i < n - 1; i++) {
    const v = i * 4;
    for (let k = 0; k < 3; k++) {
      const a = v + k, b = v + k + 1, c = v + 4 + k, d = v + 4 + k + 1;
      indices[o++] = a; indices[o++] = c; indices[o++] = b;
      indices[o++] = b; indices[o++] = c; indices[o++] = d;
    }
  }
  return { sommets, indices };
}

/* ---------- solides : tableaux entrelacés de 10 flottants (pos3, normale3, type, graine, hauteur rel., 0) ---------- */
export class Solides {
  constructor() { this.v = []; }
  sommet(x, y, z, nx, ny, nz, type, graine, hrel) { this.v.push(x, y, z, nx, ny, nz, type, graine, hrel, 0); }
  triangle(a, b, c, n, type, graine, y0, y1) {
    const h = (y) => (y1 > y0 ? borne((y - y0) / (y1 - y0), 0, 1) : 0);
    for (const p of [a, b, c]) this.sommet(p[0], p[1], p[2], n[0], n[1], n[2], type, graine, h(p[1]));
  }
  quad(a, b, c, d, n, type, graine, y0, y1) {   // a,b,c,d dans l'ordre du pourtour
    this.triangle(a, b, c, n, type, graine, y0, y1);
    this.triangle(a, c, d, n, type, graine, y0, y1);
  }
  /** Boîte orientée (angle autour de y), de y0 à y1. */
  boite(cx, cz, largeur, profondeur, y0, y1, angle, type, graine = 0, yRef0 = y0, yRef1 = y1) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const hw = largeur / 2, hd = profondeur / 2;
    const pt = (u, w, y) => [cx + u * c + w * s, y, cz - u * s + w * c];
    const b = [pt(-hw, -hd, y0), pt(hw, -hd, y0), pt(hw, hd, y0), pt(-hw, hd, y0)];
    const t = [pt(-hw, -hd, y1), pt(hw, -hd, y1), pt(hw, hd, y1), pt(-hw, hd, y1)];
    const nor = (u, w) => [u * c + w * s, 0, -u * s + w * c];
    this.quad(b[0], b[1], t[1], t[0], nor(0, -1), type, graine, yRef0, yRef1);
    this.quad(b[1], b[2], t[2], t[1], nor(1, 0), type, graine, yRef0, yRef1);
    this.quad(b[2], b[3], t[3], t[2], nor(0, 1), type, graine, yRef0, yRef1);
    this.quad(b[3], b[0], t[0], t[3], nor(-1, 0), type, graine, yRef0, yRef1);
    this.quad(t[0], t[1], t[2], t[3], [0, 1, 0], type, graine, yRef0, yRef1);
  }
  /** Prisme sur un polygone (liste [x, z]), de y0 à y1 ; toit en éventail depuis le centre. */
  polygone(poly, y0, y1, type, graine = 0) {
    const n = poly.length;
    if (n < 3) return;
    let cx = 0, cz = 0;
    for (const p of poly) { cx += p[0]; cz += p[1]; }
    cx /= n; cz /= n;
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const l = Math.hypot(dx, dz) || 1;
      const nor = [dz / l, 0, -dx / l];
      // la normale pointe vers l'extérieur : on la retourne si elle regarde le centre
      const m = [(a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cz];
      if (nor[0] * m[0] + nor[2] * m[1] < 0) { nor[0] = -nor[0]; nor[2] = -nor[2]; }
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], nor, type, graine, y0, y1);
      this.triangle([a[0], y1, a[1]], [b[0], y1, b[1]], [cx, y1, cz], [0, 1, 0], type, graine, y0, y1);
    }
  }
  /** Ruban épais le long d'une polyligne : jetées, digues. */
  ligne(pts, largeur, y0, y1, type, graine = 0) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const l = Math.hypot(dx, dz);
      if (l < 0.5) continue;
      const rx = (dz / l) * largeur / 2, rz = (-dx / l) * largeur / 2;
      const A0 = [a[0] - rx, y0, a[1] - rz], A1 = [a[0] + rx, y0, a[1] + rz];
      const B0 = [b[0] - rx, y0, b[1] - rz], B1 = [b[0] + rx, y0, b[1] + rz];
      const At0 = [A0[0], y1, A0[2]], At1 = [A1[0], y1, A1[2]], Bt0 = [B0[0], y1, B0[2]], Bt1 = [B1[0], y1, B1[2]];
      this.quad(At0, At1, Bt1, Bt0, [0, 1, 0], type, graine, y0, y1);
      this.quad(A1, B1, Bt1, At1, [rx, 0, rz].map((v) => v / (largeur / 2 || 1)), type, graine, y0, y1);
      this.quad(B0, A0, At0, Bt0, [-rx, 0, -rz].map((v) => v / (largeur / 2 || 1)), type, graine, y0, y1);
    }
  }
  /** Barre droite de section carrée entre deux points 3D : mâts, rayons, jantes, piliers. */
  barre(a, b, e, type, graine = 0, yRef0 = a[1], yRef1 = b[1]) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...d) || 1;
    const t = d.map((c) => c / l);
    const appui = Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norme(croix(t, appui));
    const w = croix(t, u);
    const h = e / 2;
    const coin = (p, su, sw) => [p[0] + (u[0] * su + w[0] * sw) * h, p[1] + (u[1] * su + w[1] * sw) * h, p[2] + (u[2] * su + w[2] * sw) * h];
    const faces = [[1, 1, 1, -1, u], [1, -1, -1, -1, w.map((c) => -c)], [-1, -1, -1, 1, u.map((c) => -c)], [-1, 1, 1, 1, w]];
    for (const [s1, s2, s3, s4, n] of faces) {
      this.quad(coin(a, s1, s2), coin(a, s3, s4), coin(b, s3, s4), coin(b, s1, s2), n, type, graine, yRef0, yRef1);
    }
  }
  /** Cylindre (ou tronc de cône si r1 ≠ r0) autour de l'axe vertical. */
  cylindre(cx, cz, r0, r1, y0, y1, segments, type, graine = 0, yRef0 = y0, yRef1 = y1) {
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2, b = ((i + 1) / segments) * Math.PI * 2;
      const n = [Math.sin((a + b) / 2), (r0 - r1) / Math.max(y1 - y0, 0.01), Math.cos((a + b) / 2)];
      const l = Math.hypot(...n);
      const P = (ang, r, y) => [cx + Math.sin(ang) * r, y, cz + Math.cos(ang) * r];
      this.quad(P(a, r0, y0), P(b, r0, y0), P(b, r1, y1), P(a, r1, y1), n.map((c) => c / l), type, graine, yRef0, yRef1);
    }
  }
  /** Coupole : demi-sphère lissée, posée à l'altitude y. */
  dome(cx, cz, r, y, segments, anneaux, type, graine = 0, yRef0 = y, yRef1 = y + r) {
    const P = (a, p) => [cx + Math.sin(a) * Math.cos(p) * r, y + Math.sin(p) * r, cz + Math.cos(a) * Math.cos(p) * r];
    const N = (a, p) => [Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)];
    const h = (v) => borne((v - yRef0) / Math.max(yRef1 - yRef0, 0.01), 0, 1);
    for (let j = 0; j < anneaux; j++) {
      const p0 = (j / anneaux) * Math.PI / 2, p1 = ((j + 1) / anneaux) * Math.PI / 2;
      for (let i = 0; i < segments; i++) {
        const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
        const coins = [[a0, p0], [a1, p0], [a1, p1], [a0, p1]];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          const [aa, pp] = coins[k];
          const q = P(aa, pp), n = N(aa, pp);
          this.sommet(q[0], q[1], q[2], n[0], n[1], n[2], type, graine, h(q[1]));
        }
      }
    }
  }
  tableau() { return new Float32Array(this.v); }
  get sommets() { return this.v.length / 10; }
}

const croix = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norme = (a) => { const l = Math.hypot(...a) || 1; return a.map((c) => c / l); };

/* ---------- maillages instanciés : 7 flottants par sommet (pos3, normale3, partie) ; hauteur (ou longueur) unité ---------- */
class Maillage {
  constructor() { this.v = []; }
  tri(a, b, c, p) {
    const n = norme(croix([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
    const m = n[1] < 0 ? n.map((x) => -x) : n;
    for (const q of [a, b, c]) this.v.push(q[0], q[1], q[2], m[0], m[1], m[2], p);
  }
  quad(a, b, c, d, p) { this.tri(a, b, c, p); this.tri(a, c, d, p); }
  /** Tube vertical à section polygonale. */
  tube(r0, r1, y0, y1, n, p, x = 0, z = 0) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283, b = ((i + 1) / n) * 6.283;
      const P = (t, r, y) => [x + Math.sin(t) * r, y, z + Math.cos(t) * r];
      const m = (a + b) / 2, nr = [Math.sin(m), 0.1, Math.cos(m)];
      for (const q of [P(a, r0, y0), P(b, r0, y0), P(b, r1, y1), P(a, r0, y0), P(b, r1, y1), P(a, r1, y1)]) {
        this.v.push(q[0], q[1], q[2], nr[0], nr[1], nr[2], p);
      }
    }
  }
  fini() { return { sommets: new Float32Array(this.v), n: this.v.length / 7 }; }
}

/** Palmier de hauteur 1 : stipe légèrement galbé, couronne de palmes retombantes. Partie 0 = stipe, 1 = palmes. */
export function palmier() {
  const m = new Maillage();
  m.tube(0.03, 0.022, 0, 0.45, 6, 0);
  m.tube(0.022, 0.02, 0.45, 0.82, 6, 0);
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283 + (i % 2) * 0.2;
    const dx = Math.sin(a), dz = Math.cos(a), lx = dz, lz = -dx;
    const L = 0.36 + (i % 3) * 0.03;
    const lev = 0.09 - (i % 2) * 0.05;
    let px = 0, py = 0.82, pz = 0, l0 = 0.012;
    const seg = 4;
    for (let k = 1; k <= seg; k++) {
      const t = k / seg;
      const x = dx * L * t, y = 0.82 + lev * Math.sin(t * 1.6) - 0.28 * t * t, z = dz * L * t;
      const lg = 0.055 * Math.sin(Math.min(1, t * 1.15) * 3.14) + 0.004;
      m.quad(
        [px - lx * l0, py, pz - lz * l0], [px + lx * l0, py, pz + lz * l0],
        [x + lx * lg, y - lg * 0.3, z + lz * lg], [x - lx * lg, y - lg * 0.3, z - lz * lg], 1,
      );
      px = x; py = y; pz = z; l0 = lg;
    }
  }
  return m.fini();
}

/** Pin parasol de hauteur 1 : fût nu, houppier en disque aplati. Partie 2 = fût, 3 = houppier. */
export function pin() {
  const m = new Maillage();
  m.tube(0.035, 0.022, 0, 0.72, 5, 2);
  const seg = 8, R = 0.46;
  const P = (t, r, y) => [Math.sin(t) * r, y, Math.cos(t) * r];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * 6.283, b = ((i + 1) / seg) * 6.283;
    m.quad(P(a, R * 0.45, 0.66), P(b, R * 0.45, 0.66), P(b, R, 0.76), P(a, R, 0.76), 3);
    m.quad(P(a, R, 0.76), P(b, R, 0.76), P(b, R * 0.8, 0.9), P(a, R * 0.8, 0.9), 3);
    m.tri(P(a, R * 0.8, 0.9), P(b, R * 0.8, 0.9), [0, 1.0, 0], 3);
  }
  return m.fini();
}

/** Bateau de longueur 1 (axe x) : coque effilée, roof, mât. Partie 4 = coque, 5 = roof, 6 = mât. */
export function bateau() {
  const m = new Maillage();
  const w = 0.16, h = 0.1;
  const C = [[-0.5, -w * 0.72], [0.12, -w], [0.5, 0], [0.12, w], [-0.5, w * 0.72]];
  for (let i = 0; i < C.length; i++) {
    const a = C[i], b = C[(i + 1) % C.length];
    m.quad([a[0] * 0.92, -0.02, a[1] * 0.85], [b[0] * 0.92, -0.02, b[1] * 0.85], [b[0], h, b[1]], [a[0], h, a[1]], 4);
  }
  m.tri([C[0][0], h, C[0][1]], [C[1][0], h, C[1][1]], [C[2][0], h, C[2][1]], 4);
  m.tri([C[0][0], h, C[0][1]], [C[2][0], h, C[2][1]], [C[3][0], h, C[3][1]], 4);
  m.tri([C[0][0], h, C[0][1]], [C[3][0], h, C[3][1]], [C[4][0], h, C[4][1]], 4);
  const r = (x0, x1, l, y0, y1, p) => {
    m.quad([x0, y0, -l], [x1, y0, -l], [x1, y1, -l], [x0, y1, -l], p);
    m.quad([x0, y0, l], [x1, y0, l], [x1, y1, l], [x0, y1, l], p);
    m.quad([x0, y0, -l], [x0, y0, l], [x0, y1, l], [x0, y1, -l], p);
    m.quad([x1, y0, -l], [x1, y0, l], [x1, y1, l], [x1, y1, -l], p);
    m.quad([x0, y1, -l], [x1, y1, -l], [x1, y1, l], [x0, y1, l], p);
  };
  r(-0.26, 0.08, 0.1, h, h + 0.08, 5);
  m.tube(0.009, 0.005, h, 1.05, 3, 6, 0.04, 0);
  return m.fini();
}

/** Lueurs (plaquettes additives) : x, y, z, taille, r, g, b, phase. */
export class Lueurs {
  constructor() { this.v = []; }
  ajouter(x, y, z, taille, couleur, phase = 0) { this.v.push(x, y, z, taille, couleur[0], couleur[1], couleur[2], phase); }
  tableau() { return new Float32Array(this.v); }
  get nombre() { return this.v.length / 8; }
}
