// Assemble les solides et les lueurs du décor à partir des données réelles :
// lampadaires le long des tronçons éclairés, digues et pontons des ports, repères modelés à la main, grande roue.
import { Solides, Lueurs, LARGEUR_ROUTE } from './maillages.js';

// couleurs linéaires des lueurs
const SODIUM = [1.0, 0.516, 0.179];
const CHAMP = [0.883, 0.659, 0.289];
const ROUGE = [1.0, 0.04, 0.02];
const VERT = [0.08, 0.9, 0.18];

// types de solides (voir SOLIDE_FS)
const PIERRE = 0, BATI = 1, TOIT = 2, MAT = 3, MONUMENT = 4, METAL = 5, CUIVRE = 6, NACELLE = 7;

function lampadaires(donnees, solides, lueurs) {
  const { route } = donnees;
  const pas = 34;
  for (let s = 20; s < route.longueur - 20; s += pas) {
    const [x, z, alt] = route.position(s);
    const i = Math.min(route.n - 1, Math.round(s / (route.longueur / (route.n - 1))));
    if (route.lampe[i] < 0.22) continue;
    const a = route.position(s - 4), b = route.position(s + 4);
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const rx = tz, rz = -tx;
    const mx = x + rx * (LARGEUR_ROUTE + 0.5), mz = z + rz * (LARGEUR_ROUTE + 0.5);
    solides.boite(mx, mz, 0.22, 0.22, alt - 0.5, alt + 7.2, 0, MAT);
    // la crosse avance au-dessus de la chaussée
    const hx = mx - rx * 1.6, hz = mz - rz * 1.6;
    solides.boite((mx + hx) / 2, (mz + hz) / 2, 0.14, 1.7, alt + 7.0, alt + 7.2, Math.atan2(-rx, -rz), MAT);
    lueurs.ajouter(hx, alt + 6.9, hz, 1.6 + 1.2 * Math.min(1, route.lampe[i] * 2), SODIUM, (s * 0.013) % 1);
  }
}

function digues(donnees, solides, lueurs) {
  donnees.digues.forEach((d, k) => {
    if (!d.pts || d.pts.length < 2) return;
    const ponton = d.type === 'pier';
    solides.ligne(d.pts, ponton ? 2.4 : 6, -0.5, ponton ? 1.0 : 2.8, PIERRE);
    const bout = d.pts[d.pts.length - 1], debut = d.pts[0];
    if (ponton) return;
    // feux d'entrée de port : vert à un bout, rouge à l'autre (convention balisage)
    lueurs.ajouter(bout[0], 5.0, bout[1], 1.3, k % 2 ? ROUGE : VERT, 0.1 * (k + 1));
    if (Math.hypot(bout[0] - debut[0], bout[1] - debut[1]) > 60) lueurs.ajouter(debut[0], 5.0, debut[1], 1.0, k % 2 ? VERT : ROUGE, 0.13 * (k + 2));
  });
}

const bornes = (poly) => {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const p of poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  return { x0, x1, z0, z1, l: x1 - x0, h: z1 - z0 };
};

/* ---------- repères modelés à la main : interprétations, à l'emplacement et aux dimensions relevés ---------- */
function tourCarree(l, sol, solides, lueurs) {
  const base = sol(l.x, l.z);
  const b = l.emprise ? bornes(l.emprise) : { l: 12, h: 12 };
  const w = Math.max(8, Math.min(16, (b.l + b.h) / 2));
  const h = Math.max(11, Math.min(28, l.hauteur || 18));
  if (l.emprise?.length >= 3) solides.polygone(l.emprise, base - 2, base + h, MONUMENT);
  else solides.boite(l.x, l.z, w, w, base - 2, base + h, 0, MONUMENT, 0, base, base + h + 2);
  // créneaux
  for (let i = -2; i <= 2; i++) {
    for (const [dx, dz] of [[i * 0.22, -0.5], [i * 0.22, 0.5], [-0.5, i * 0.22], [0.5, i * 0.22]]) {
      if (i % 2) continue;
      solides.boite(l.x + dx * w, l.z + dz * w, w * 0.14, w * 0.14, base + h, base + h + 1.5, 0, MONUMENT, 0, base, base + h + 2);
    }
  }
  lueurs.ajouter(l.x, base + h + 3, l.z, 2.4, CHAMP, 0.2);
}

function basilique(l, sol, solides, lueurs) {
  const base = sol(l.x, l.z);
  const b = l.emprise ? bornes(l.emprise) : { x0: l.x - 18, x1: l.x + 18, z0: l.z - 12, z1: l.z + 12, l: 36, h: 24 };
  const hNef = Math.max(12, Math.min(22, l.hauteur || 17));
  const yr = base + hNef + 22;
  if (l.emprise?.length >= 3) solides.polygone(l.emprise, base - 2, base + hNef, MONUMENT, 0);
  else solides.boite(l.x, l.z, b.l, b.h, base - 2, base + hNef, 0, MONUMENT, 0, base, yr);
  // tambour et coupole au centre
  const r = Math.min(b.l, b.h) * 0.3;
  solides.cylindre(l.x, l.z, r * 1.05, r * 1.05, base + hNef, base + hNef + 7, 16, MONUMENT, 0, base, yr);
  solides.dome(l.x, l.z, r, base + hNef + 7, 16, 6, CUIVRE, 0, base, yr);
  solides.cylindre(l.x, l.z + 0, 0.5, 0.2, base + hNef + 7 + r, base + hNef + 7 + r + 3, 6, MONUMENT, 0, base, yr);
  // clocher à l'angle, plus haut que la coupole
  const cx = b.x1 - 4, cz = b.z0 + 4;
  const hc = hNef + 26;
  solides.boite(cx, cz, 8, 8, base - 2, base + hc, 0, MONUMENT, 0, base, base + hc);
  solides.boite(cx, cz, 9.2, 9.2, base + hc, base + hc + 1, 0, MONUMENT, 0, base, base + hc);
  solides.dome(cx, cz, 3.6, base + hc + 1, 12, 4, CUIVRE, 0, base, base + hc);
  lueurs.ajouter(cx, base + hc + 6, cz, 2.0, CHAMP, 0.3);
  lueurs.ajouter(l.x, base + hNef + 7 + r + 3.4, l.z, 1.6, CHAMP, 0.35);
}

function tourIleDOr(l, sol, solides, lueurs) {
  const base = Math.max(sol(l.x, l.z), 6);
  const h = Math.max(14, Math.min(22, l.hauteur || 18));
  solides.cylindre(l.x, l.z, 3.6, 3.2, base - 3, base + h, 12, MONUMENT, 0, base, base + h);
  solides.cylindre(l.x, l.z, 4.4, 4.4, base + h, base + h + 2.2, 12, MONUMENT, 0, base, base + h);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    solides.boite(l.x + Math.sin(a) * 4.1, l.z + Math.cos(a) * 4.1, 1.2, 1.2, base + h + 2.2, base + h + 3.4, a, MONUMENT, 0, base, base + h);
  }
  lueurs.ajouter(l.x, base + h + 5, l.z, 2.0, CHAMP, 0.4);
}

function semaphore(l, sol, solides, lueurs) {
  const base = sol(l.x, l.z);
  if (l.emprise?.length >= 3) solides.polygone(l.emprise, base - 2, base + Math.min(10, l.hauteur || 7), BATI, 0.3);
  else solides.boite(l.x, l.z, 10, 7, base - 2, base + 7, 0.2, BATI, 0.3, base, base + 16);
  solides.boite(l.x, l.z, 3.5, 3.5, base + 7, base + 11, 0.2, BATI, 0.3, base, base + 16);
  solides.barre([l.x, base + 11, l.z], [l.x, base + 20, l.z], 0.4, MAT);
  lueurs.ajouter(l.x, base + 20.6, l.z, 1.6, ROUGE, 0.55);
}

function reperes(donnees, lieux, solides, lueurs) {
  const sol = (x, z) => Math.max(0, donnees.altitudeA(x, z));
  const dispo = (id) => (lieux?.[id]?.trouve ? lieux[id] : null);
  const l1 = dispo('tour-carree');
  if (l1) tourCarree(l1, sol, solides, lueurs);
  const l2 = dispo('basilique');
  if (l2) basilique(l2, sol, solides, lueurs);
  const l3 = dispo('tour-ile-d-or');
  if (l3) tourIleDOr(l3, sol, solides, lueurs);
  const l4 = dispo('semaphore');
  if (l4) semaphore(l4, sol, solides, lueurs);
}

/* ---------- grande roue : 33 m au total, 30 m de diamètre, 24 nacelles ---------- */
export const HAUTEUR_ROUE = 33;
const R_ROUE = 15;
const DEMI_AXE = 1.6;

export function grandeRoue() {
  const S = new Solides();
  const P0 = 0, P1 = 1;
  const marque = (debut, part, gx = 0, gy = 0) => {
    // Solides écrit 10 flottants par sommet : on détourne les trois derniers pour la roue
    for (let i = debut; i < S.v.length; i += 10) { S.v[i + 7] = part; S.v[i + 8] = gx; S.v[i + 9] = gy; }
  };
  const ajouter = (part, f, gx, gy) => { const d = S.v.length; f(); marque(d, part, gx, gy); };

  const n = 48, nr = 24;
  const pt = (a, r, z) => [Math.cos(a) * r, Math.sin(a) * r, z];
  // jantes, rayons, entretoises : tout tourne
  ajouter(P1, () => {
    for (const z of [-DEMI_AXE, DEMI_AXE]) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
        S.barre(pt(a, R_ROUE, z), pt(b, R_ROUE, z), 0.42, METAL);
        S.barre(pt(a, R_ROUE * 0.72, z), pt(b, R_ROUE * 0.72, z), 0.16, METAL);
      }
      for (let i = 0; i < nr; i++) {
        const a = (i / nr) * Math.PI * 2;
        S.barre(pt(a, 0.8, z * 0.7), pt(a, R_ROUE, z), 0.16, METAL);
      }
    }
    for (let i = 0; i < nr; i++) {
      const a = (i / nr) * Math.PI * 2;
      S.barre(pt(a, R_ROUE, -DEMI_AXE), pt(a, R_ROUE, DEMI_AXE), 0.2, METAL);
    }
    S.barre([0, 0, -DEMI_AXE - 0.6], [0, 0, DEMI_AXE + 0.6], 1.3, METAL);
  });
  // nacelles : elles restent à l'horizontale pendant la rotation
  for (let i = 0; i < nr; i++) {
    const a = (i / nr) * Math.PI * 2;
    const gx = Math.cos(a) * R_ROUE, gy = Math.sin(a) * R_ROUE;
    ajouter(2, () => {
      const y0 = gy - 2.7, y1 = gy - 0.9;
      S.boite(gx, 0, 2.2, 2.0, y0, y1, 0, NACELLE, 0, 0, 1);
      S.boite(gx, 0, 2.5, 2.3, y1, y1 + 0.3, 0, METAL, 0, 0, 1);
      S.barre([gx, y1 + 0.3, 0], [gx, gy, 0], 0.14, METAL);
    }, gx, gy);
  }
  // pylônes en A, de part et d'autre, et quai d'embarquement
  ajouter(P0, () => {
    const yb = -(HAUTEUR_ROUE - R_ROUE - 0.0);
    for (const z of [-DEMI_AXE - 1.4, DEMI_AXE + 1.4]) {
      S.barre([-6.6, yb, z * 1.8], [0, 0, z], 0.7, METAL);
      S.barre([6.6, yb, z * 1.8], [0, 0, z], 0.7, METAL);
      S.barre([-4.2, yb * 0.62, z * 1.5], [4.2, yb * 0.62, z * 1.5], 0.3, METAL);
    }
    S.boite(0, 0, 18, 9, yb - 1, yb + 1.1, 0, NACELLE, 0, 0, 1);
    S.boite(0, 7.5, 7, 4, yb, yb + 3.2, 0, METAL, 0, 0, 1);
  });

  // ampoules
  const led = [];
  const ajouterLed = (a, r, z, taille, tourne) => led.push(Math.cos(a) * r, Math.sin(a) * r, z, taille, a, r / R_ROUE, tourne, 0);
  for (const z of [-DEMI_AXE, DEMI_AXE]) {
    for (let i = 0; i < 120; i++) ajouterLed((i / 120) * Math.PI * 2, R_ROUE, z, 1.0, 1);
    for (let i = 0; i < nr; i++) {
      const a = (i / nr) * Math.PI * 2;
      for (let k = 1; k <= 9; k++) ajouterLed(a, (k / 10) * R_ROUE, z, 0.72, 1);
    }
  }
  return { sommets: S.tableau(), n: S.sommets, leds: new Float32Array(led), nLeds: led.length / 8 };
}

export function construireDecor(donnees, lieux) {
  const solides = new Solides();
  const lueurs = new Lueurs();
  lampadaires(donnees, solides, lueurs);
  digues(donnees, solides, lueurs);
  reperes(donnees, lieux, solides, lueurs);
  return { solides, lueurs };
}
