// Maths de caméra pour la scène du littoral.
// Repère du monde : x = est, y = haut, z = nord (mètres). Ce repère est « gauche » ; la matrice de vue
// ci-dessous le convertit (droite = est quand on regarde le nord), donc l'image n'est pas inversée.
// Les faces des triangles changent de sens : on ne cull jamais.

export const borne = (x, a, b) => Math.min(b, Math.max(a, x));
export const lisse = (t) => t * t * (3 - 2 * t);
export const melange = (a, b, t) => a + (b - a) * t;

/** Cap en radians (0 = nord, pi/2 = est), pente en radians (négatif = regarde vers le bas). */
export function base(cap, pente) {
  const sc = Math.sin(cap), cc = Math.cos(cap), sp = Math.sin(pente), cp = Math.cos(pente);
  return {
    av: [sc * cp, sp, cc * cp],
    droite: [cc, 0, -sc],
    haut: [-sc * sp, cp, -cc * sp],
  };
}

const point = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Matrice de vue (colonnes) depuis l'œil et la base de la caméra. */
export function vue(oeil, b) {
  const R = b.droite, U = b.haut, B = [-b.av[0], -b.av[1], -b.av[2]];
  return new Float32Array([
    R[0], U[0], B[0], 0,
    R[1], U[1], B[1], 0,
    R[2], U[2], B[2], 0,
    -point(R, oeil), -point(U, oeil), -point(B, oeil), 1,
  ]);
}

export function perspective(fovy, aspect, proche, loin) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (proche - loin);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (loin + proche) * nf, -1,
    0, 0, 2 * loin * proche * nf, 0,
  ]);
}

export function multiplier(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}

/** Interpolation d'angle par le plus court chemin. */
export function angleVers(a, b, t) {
  let d = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return a + d * t;
}
