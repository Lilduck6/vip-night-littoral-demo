// Formatage partagé navigateur / serveur.

// 5990 → « 59,90 € », 2500 → « 25 € » (espace insécable avant le symbole)
export function euros(cents) {
  const e = cents / 100;
  const nombre = Number.isInteger(e) ? String(e) : e.toFixed(2).replace('.', ',');
  return `${nombre} €`;
}
