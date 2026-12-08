// Les silhouettes sont définies une fois dans le sprite d'index.html (#p-<forme>).
const FORMES = new Set(['bouteille', 'flasque', 'champagne', 'vin', 'pack', 'canette', 'pet', 'brique', 'sachet', 'boite']);

export function picto(forme) {
  const f = FORMES.has(forme) ? forme : 'boite';
  return `<svg viewBox="0 0 80 120" aria-hidden="true" focusable="false"><use href="#p-${f}"/></svg>`;
}
