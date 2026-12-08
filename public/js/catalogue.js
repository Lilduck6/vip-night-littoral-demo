// Affichage du catalogue : filtres, rayons, cartes produit, boutons d'ajout.
import { picto } from './pictos.js';
import { euros } from './format.js';
import { enCentimes } from './calcul.js';
import * as panier from './panier.js';

const echapper = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const normaliser = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function monterCatalogue({ catalogue, racine, filtresRacine, recherche, vendable }) {
  const { produits, categories, boutique } = catalogue;
  const etat = { categorie: 'tout', sous: 'toutes', q: '' };

  const action = (p) => {
    if (!vendable || !(p.prix > 0)) {
      return `<a class="ajouter" href="tel:${boutique.telephone}" aria-label="Commander ${echapper(p.nom)} par téléphone">Appeler</a>`;
    }
    const q = panier.quantite(p.id);
    if (q === 0) {
      return `<button class="ajouter" type="button" data-act="ajout" data-id="${p.id}" aria-label="Ajouter ${echapper(p.nom)} ${echapper(p.format)} au panier">Ajouter</button>`;
    }
    return `<div class="pas" role="group" aria-label="Quantité de ${echapper(p.nom)}">
      <button type="button" data-act="moins" data-id="${p.id}" aria-label="Retirer un ${echapper(p.nom)}">−</button>
      <output aria-live="polite">${q}</output>
      <button type="button" data-act="plus" data-id="${p.id}" aria-label="Ajouter un ${echapper(p.nom)}"${q >= boutique.max_par_article ? ' disabled' : ''}>+</button>
    </div>`;
  };

  const carte = (p, badge, i = 0) => `
    <article class="produit" data-produit="${p.id}" style="--i:${Math.min(i, 11)}">
      ${p.image
        ? `<div class="produit__visuel produit__visuel--photo"><div class="produit__photo"><img src="${p.image}" alt="${echapper(p.nom)} ${echapper(p.format)}" width="480" height="480" loading="lazy" decoding="async"></div></div>`
        : `<div class="produit__visuel">${picto(p.forme)}</div>`}
      <div class="produit__corps">
        <h4 class="produit__nom">${echapper(p.nom)}</h4>
        <p class="produit__format">${echapper(p.format)}</p>
        <div class="produit__pied">
          ${p.prix > 0 ? `<span class="prix">${euros(enCentimes(p.prix))}</span>` : '<span class="prix prix--demande">Prix sur demande</span>'}
          <span class="produit__action">${action(p)}</span>
        </div>
      </div>
    </article>`;

  const rayon = (titre, liste, badge = false) => liste.length ? `
    <section class="rayon" aria-label="${echapper(titre)}">
      <h3 class="rayon__titre">${echapper(titre)}<span class="rayon__nombre">${liste.length} référence${liste.length > 1 ? 's' : ''}</span></h3>
      <div class="grille">${liste.map((p, i) => carte(p, badge, i)).join('')}</div>
    </section>` : '';

  function rayons() {
    racine.classList.toggle('en-recherche', Boolean(etat.q)); // pas d'entrée en cascade à chaque lettre tapée
    if (etat.q) {
      const mots = normaliser(etat.q).split(/\s+/).filter(Boolean);
      const trouves = produits.filter((p) => {
        const texte = normaliser(`${p.nom} ${p.format}`);
        return mots.every((m) => texte.includes(m));
      });
      racine.innerHTML = trouves.length
        ? rayon(`Résultats pour « ${etat.q.trim()} »`, trouves)
        : `<p class="vide">Aucune référence pour « ${echapper(etat.q.trim())} ». Une bouteille précise ? Appelez-nous au <a href="tel:${boutique.telephone}">${boutique.telephone_affichage}</a>.</p>`;
      return;
    }
    const cats = etat.categorie === 'tout' ? categories : categories.filter((c) => c.id === etat.categorie);
    const html = [];
    for (const c of cats) {
      const deLaCat = produits.filter((p) => p.categorie === c.id);
      if (c.sous.length) {
        const sous = etat.sous === 'toutes' ? c.sous : c.sous.filter((s) => s.id === etat.sous);
        for (const s of sous) html.push(rayon(s.nom, deLaCat.filter((p) => p.sous === s.id)));
      } else {
        html.push(rayon(c.nom, deLaCat));
      }
    }
    racine.innerHTML = html.join('') || '<p class="vide">Rien dans cette sélection.</p>';
  }

  function filtres() {
    const puce = (cle, valeur, texte, actif, classe = '') =>
      `<button class="puce ${classe}" type="button" data-filtre="${cle}" data-valeur="${valeur}" aria-pressed="${actif}">${echapper(texte)}</button>`;
    const principal = [puce('categorie', 'tout', 'Tout', etat.categorie === 'tout'),
      ...categories.map((c) => puce('categorie', c.id, c.nom, etat.categorie === c.id))].join('');
    const cat = categories.find((c) => c.id === etat.categorie);
    const sous = cat && cat.sous.length
      ? `<div class="filtres filtres--sous" role="group" aria-label="Type d'alcool">${[puce('sous', 'toutes', 'Tous', etat.sous === 'toutes', 'puce--sous'),
        ...cat.sous.map((s) => puce('sous', s.id, s.nom, etat.sous === s.id, 'puce--sous'))].join('')}</div>` : '';
    filtresRacine.innerHTML = `<div class="filtres" role="group" aria-label="Catégories">${principal}</div>${sous}`;
  }

  if (recherche) {
    recherche.addEventListener('input', () => { etat.q = recherche.value; rayons(); });
  }

  filtresRacine.addEventListener('click', (e) => {
    const b = e.target.closest('[data-filtre]');
    if (!b) return;
    if (recherche && etat.q) { recherche.value = ''; etat.q = ''; } // un filtre repart de la carte entière
    if (b.dataset.filtre === 'categorie') { etat.categorie = b.dataset.valeur; etat.sous = 'toutes'; } else etat.sous = b.dataset.valeur;
    filtres(); rayons();
  });

  racine.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.dataset.id;
    const q = panier.quantite(id);
    const carteEl = b.closest('[data-produit]');
    const monte = b.dataset.act !== 'moins';
    panier.definir(id, monte ? q + 1 : q - 1, boutique.max_par_article); // re-rend les boutons de façon synchrone
    // le clavier garde son bouton : « Ajouter » devient « + », « − » devient « Ajouter » à zéro
    const suite = monte ? 'plus' : (q - 1 > 0 ? 'moins' : 'ajout');
    carteEl.querySelector(`[data-act="${suite}"]`)?.focus({ preventScroll: true });
  });

  // met à jour seulement les boutons (pas toute la grille) quand le panier change
  panier.abonner(() => {
    racine.querySelectorAll('[data-produit]').forEach((el) => {
      const p = produits.find((x) => x.id === el.dataset.produit);
      el.querySelector('.produit__action').innerHTML = action(p);
    });
  });

  filtres();
  rayons();
}
