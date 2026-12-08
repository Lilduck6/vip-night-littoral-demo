// État du panier : { idProduit: quantité }, gardé dans localStorage (jamais d'argent côté navigateur).
const CLE = 'vns-panier';
const abonnes = new Set();
let etat = lire();

function lire() {
  try {
    const brut = JSON.parse(localStorage.getItem(CLE) || '{}');
    return Object.fromEntries(Object.entries(brut).filter(([, q]) => Number.isInteger(q) && q > 0));
  } catch { return {}; }
}

function sauver() {
  try { localStorage.setItem(CLE, JSON.stringify(etat)); } catch { /* navigation privée */ }
  abonnes.forEach((fn) => fn());
}

export const quantite = (id) => etat[id] || 0;
export const lignes = () => Object.entries(etat).map(([id, qte]) => ({ id, qte }));
export const nombreArticles = () => Object.values(etat).reduce((s, q) => s + q, 0);
export const abonner = (fn) => { abonnes.add(fn); return () => abonnes.delete(fn); };

export function definir(id, qte, max) {
  const q = Math.max(0, Math.min(max, qte));
  if (q === 0) delete etat[id]; else etat[id] = q;
  sauver();
}

export function vider() { etat = {}; sauver(); }

// Retire les articles qui ne sont plus au catalogue ou sans prix.
export function purger(catalogue) {
  const valides = new Set(catalogue.produits.filter((p) => p.prix > 0).map((p) => p.id));
  const avant = Object.keys(etat).length;
  etat = Object.fromEntries(Object.entries(etat).filter(([id]) => valides.has(id)));
  if (Object.keys(etat).length !== avant) sauver();
}
