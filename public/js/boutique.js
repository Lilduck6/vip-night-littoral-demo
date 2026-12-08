// Page d'accueil : catalogue, zones, tiroir de commande.
import { chargerCatalogue, afficherStatut, verifierMajeur, apparitions } from './commun.js';
import { monterCatalogue } from './catalogue.js';
import { monterTiroir } from './tiroir.js';
import { euros } from './format.js';
import { enCentimes } from './calcul.js';
import * as panier from './panier.js';
import { entree, monterMouvement } from './motion.js';
import { monterRoute } from './route/parcours.js';

const echapper = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function zones(catalogue) {
  const el = document.getElementById('liste-zones');
  if (!el) return;
  const vendable = catalogue.boutique.pret_a_vendre;
  el.innerHTML = catalogue.zones.map((z) => `
    <li><button class="zone" type="button" data-ville="${echapper(z.ville)}" aria-pressed="false"><span>${echapper(z.ville)}</span>
    ${vendable ? `<span class="frais">${z.frais > 0 ? euros(enCentimes(z.frais)) : 'offerte'}</span>` : ''}
    ${z.sur_demande ? '<span class="demande">sur demande</span>' : ''}</button></li>`).join('');
}

async function demarrer() {
  verifierMajeur();
  entree();
  monterRoute();
  apparitions();
  let catalogue;
  try { catalogue = await chargerCatalogue(); } catch {
    document.getElementById('catalogue-racine').innerHTML = `<p class="vide">La carte ne se charge pas. Appelez-nous : <a href="tel:+33600000000">06 00 00 00 00</a>.</p>`;
    return;
  }
  afficherStatut(catalogue.boutique.horaires);
  panier.purger(catalogue);
  zones(catalogue);
  monterCatalogue({
    catalogue,
    racine: document.getElementById('catalogue-racine'),
    filtresRacine: document.getElementById('catalogue-filtres'),
    recherche: document.getElementById('recherche'),
    vendable: catalogue.boutique.pret_a_vendre,
  });
  const tiroir = monterTiroir({ catalogue });
  monterMouvement({ catalogue, tiroir });
  if (!catalogue.boutique.pret_a_vendre) {
    document.querySelectorAll('[data-ouvrir-panier]').forEach((b) => { b.hidden = true; });
    const cta = document.getElementById('cta-commander');
    if (cta) cta.textContent = 'Voir la carte';
    document.getElementById('livraison-puce')?.setAttribute('hidden', '');
    document.getElementById('note-catalogue').textContent = 'La commande se passe par téléphone : un appel suffit.';
  }
}

demarrer();
