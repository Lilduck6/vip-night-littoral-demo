// Calculs d'argent partagés entre le navigateur et le serveur.
// Tout est en centimes (entiers) : jamais de flottants pour de l'argent.

export const enCentimes = (euros) => Math.round(Number(euros) * 100);

export function trouverZone(zones, ville) {
  const v = String(ville || '').trim().toLowerCase();
  return zones.find((z) => z.ville.toLowerCase() === v) || null;
}

// panier : [{ id, qte }] — catalogue : le contenu de produits.json
export function calculerCommande(catalogue, panier, ville) {
  const produits = new Map(catalogue.produits.map((p) => [p.id, p]));
  const lignes = [];
  for (const { id, qte } of panier) {
    const p = produits.get(id);
    if (!p) continue;
    const prixCents = enCentimes(p.prix);
    lignes.push({
      id: p.id,
      nom: p.nom,
      format: p.format || '',
      qte,
      prixCents,
      totalCents: prixCents * qte,
    });
  }
  const sousTotalCents = lignes.reduce((s, l) => s + l.totalCents, 0);
  const zone = trouverZone(catalogue.zones, ville);
  const fraisCents = zone && lignes.length ? enCentimes(zone.frais) : 0;
  // le minimum dépend de la commune (FAQ du site d'origine) ; sans commune choisie, rien à vérifier encore
  const minimumCents = zone ? enCentimes(zone.minimum ?? catalogue.boutique.commande_minimum ?? 0) : 0;
  return {
    lignes,
    sousTotalCents,
    fraisCents,
    totalCents: sousTotalCents + fraisCents,
    minimumCents,
    minimumAtteint: sousTotalCents >= minimumCents,
    zone,
  };
}
