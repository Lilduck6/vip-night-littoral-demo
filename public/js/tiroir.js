// Version publique : la commande et le paiement sont retirés. Il reste le choix de la commune.
import { enCentimes } from './calcul.js';
import { euros } from './format.js';

const echapper = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CLE_VILLE = 'vns-ville';

export function monterTiroir({ catalogue }) {
  const { boutique, zones } = catalogue;
  const selCat = document.getElementById('ville-catalogue');
  const infoCat = document.getElementById('ville-info');
  if (!selCat) return { ouvrir() {} };

  selCat.innerHTML = '<option value="">Choisir votre commune</option>' + zones.map((z) =>
    `<option value="${echapper(z.ville)}">${echapper(z.ville)} (minimum ${euros(enCentimes(z.minimum ?? boutique.commande_minimum ?? 0))}${z.sur_demande ? ', sur demande' : ''})</option>`).join('');
  try {
    const v = localStorage.getItem(CLE_VILLE);
    if (v && zones.some((z) => z.ville === v)) selCat.value = v;
  } catch { /* ignoré */ }

  function informer() {
    if (!infoCat) return;
    const z = zones.find((x) => x.ville === selCat.value);
    const min = z ? enCentimes(z.minimum ?? boutique.commande_minimum ?? 0) : 0;
    infoCat.textContent = z
      ? `${z.frais > 0 ? `Livraison ${euros(enCentimes(z.frais))}` : 'Livraison offerte'} · ${z.sur_demande ? 'sur demande, selon les livreurs' : boutique.delai}${min ? ` · commande minimum ${euros(min)}` : ''}`
      : "Choisissez votre commune : livraison, délai et minimum s'affichent ici.";
  }
  selCat.addEventListener('change', () => {
    try { localStorage.setItem(CLE_VILLE, selCat.value); } catch { /* ignoré */ }
    informer();
  });
  informer();
  return { ouvrir() {} };
}
