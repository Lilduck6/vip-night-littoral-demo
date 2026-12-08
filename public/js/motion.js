// Mouvement : entrée du héros, raccourcis, vol vers le panier, cadran des horaires, trajet du livreur.
// Tout est décoratif ou accélérateur : sans ce module, la carte et la commande fonctionnent.
import * as panier from './panier.js';
import { heureParis, estOuvert } from './horaires.js';
import { euros } from './format.js';
import { enCentimes } from './calcul.js';

const reduit = matchMedia('(prefers-reduced-motion: reduce)').matches;
const souris = matchMedia('(hover: hover) and (pointer: fine)').matches;
const NS = 'http://www.w3.org/2000/svg';
const lisser = (t) => 1 - (1 - t) ** 3;
const rafs = new Map();

// Interpole de `de` à `vers` en `ms` ; une nouvelle animation de la même clé annule la précédente.
function animer(cle, de, vers, ms, rendu) {
  cancelAnimationFrame(rafs.get(cle));
  if (reduit || de === vers) { rendu(vers); return; }
  const debut = performance.now();
  const pas = (maintenant) => {
    const t = Math.min(1, (maintenant - debut) / ms);
    rendu(de + (vers - de) * lisser(t));
    if (t < 1) rafs.set(cle, requestAnimationFrame(pas));
  };
  rafs.set(cle, requestAnimationFrame(pas));
}

function aLaVue(el, action) {
  if (!el) return;
  if (!('IntersectionObserver' in window)) { action(); return; }
  const obs = new IntersectionObserver((entrees) => {
    if (entrees.some((e) => e.isIntersecting)) { obs.disconnect(); action(); }
  }, { threshold: 0.35 });
  obs.observe(el);
}

// Les animations d'entrée attendent la fin de la vérification d'âge.
export function entree() {
  const html = document.documentElement;
  const age = document.getElementById('age');
  if (age && age.open) age.addEventListener('close', () => setTimeout(() => html.classList.add('pret'), 150), { once: true });
  else html.classList.add('pret');
}

/* ---------- raccourcis par rayon ---------- */
function raccourcis() {
  document.querySelectorAll('[data-raccourci]').forEach((b) => b.addEventListener('click', () => {
    const [cat, sous] = b.dataset.raccourci.split(':');
    document.querySelector(`[data-filtre="categorie"][data-valeur="${cat}"]`)?.click();
    if (sous) document.querySelector(`[data-filtre="sous"][data-valeur="${sous}"]`)?.click();
    document.getElementById('catalogue-racine')?.scrollIntoView({ behavior: reduit ? 'auto' : 'smooth', block: 'start' });
  }));
}

/* ---------- refaire la dernière commande ---------- */
function refaire(catalogue, tiroir) {
  const bouton = document.getElementById('refaire');
  if (!bouton || !catalogue.boutique.pret_a_vendre) return;
  let derniere = [];
  try { derniere = JSON.parse(localStorage.getItem('vns-derniere') || '[]'); } catch { /* ignoré */ }
  const valides = new Set(catalogue.produits.filter((p) => p.prix > 0).map((p) => p.id));
  derniere = (Array.isArray(derniere) ? derniere : []).filter((l) => valides.has(l.id) && Number.isInteger(l.qte) && l.qte > 0);
  if (!derniere.length) return;
  const n = derniere.reduce((s, l) => s + l.qte, 0);
  bouton.textContent = `Refaire ma dernière commande · ${n} article${n > 1 ? 's' : ''}`;
  bouton.hidden = panier.nombreArticles() > 0;
  panier.abonner(() => { if (panier.nombreArticles() > 0) bouton.hidden = true; });
  bouton.addEventListener('click', () => {
    derniere.forEach((l) => panier.definir(l.id, l.qte, catalogue.boutique.max_par_article));
    tiroir?.ouvrir(1);
  });
}

/* ---------- pointeur : héros, boutons aimantés, cartes inclinées ---------- */
function pointeur() {
  if (!souris || reduit) return;
  const art = document.querySelector('.hero__art');
  if (art) {
    let envol = 0;
    const hero = art.closest('.hero');
    hero.addEventListener('pointermove', (e) => {
      cancelAnimationFrame(envol);
      envol = requestAnimationFrame(() => {
        const r = hero.getBoundingClientRect();
        art.style.setProperty('--px', (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
        art.style.setProperty('--py', (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
      });
    });
    hero.addEventListener('pointerleave', () => { art.style.setProperty('--px', '0'); art.style.setProperty('--py', '0'); });
  }

  document.querySelectorAll('.aimant').forEach((b) => {
    b.addEventListener('pointermove', (e) => {
      const r = b.getBoundingClientRect();
      b.style.setProperty('--mx', `${((e.clientX - r.left - r.width / 2) * 0.18).toFixed(1)}px`);
      b.style.setProperty('--my', `${((e.clientY - r.top - r.height / 2) * 0.3).toFixed(1)}px`);
    });
    b.addEventListener('pointerleave', () => { b.style.setProperty('--mx', '0px'); b.style.setProperty('--my', '0px'); });
  });

  const racine = document.getElementById('catalogue-racine');
  let plan = 0;
  racine.addEventListener('pointermove', (e) => {
    const carte = e.target.closest('.produit');
    if (!carte) return;
    cancelAnimationFrame(plan);
    plan = requestAnimationFrame(() => {
      const r = carte.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      carte.style.setProperty('--ry', `${((x - 0.5) * 9).toFixed(2)}deg`);
      carte.style.setProperty('--rx', `${((0.5 - y) * 9).toFixed(2)}deg`);
      carte.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
      carte.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
    });
  });
  racine.addEventListener('pointerout', (e) => {
    const carte = e.target.closest('.produit');
    if (!carte || carte.contains(e.relatedTarget)) return;
    carte.style.setProperty('--rx', '0deg');
    carte.style.setProperty('--ry', '0deg');
  });
}

/* ---------- la bouteille s'envole vers le panier ---------- */
function envol() {
  const racine = document.getElementById('catalogue-racine');
  // phase de capture : le clic re-rend les boutons avant que les écouteurs de bulle ne s'exécutent
  racine.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act="ajout"],[data-act="plus"]');
    if (!b) return;
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(8);
    const img = b.closest('.produit')?.querySelector('.produit__photo img');
    if (reduit || !img) return;
    const depart = img.getBoundingClientRect();
    const src = img.currentSrc || img.src;
    requestAnimationFrame(() => {
      const cible = [...document.querySelectorAll('.barre-panier, .bouton-icone--panier')].find((el) => el.getBoundingClientRect().width > 0);
      if (!cible) return;
      const arrivee = cible.getBoundingClientRect();
      const taille = 56;
      const x0 = depart.left + depart.width / 2 - taille / 2;
      const y0 = depart.top + depart.height / 2 - taille / 2;
      const x1 = arrivee.left + arrivee.width / 2 - taille / 2;
      const y1 = arrivee.top + arrivee.height / 2 - taille / 2;
      const vol = document.createElement('div');
      vol.className = 'vol';
      vol.setAttribute('aria-hidden', 'true');
      vol.innerHTML = `<img src="${src}" alt="">`;
      document.body.append(vol);
      const anim = vol.animate([
        { transform: `translate(${x0}px, ${y0}px) scale(1)`, opacity: 1 },
        { transform: `translate(${(x0 + x1) / 2}px, ${Math.min(y0, y1) - 70}px) scale(.8)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${x1}px, ${y1}px) scale(.25)`, opacity: 0.5 },
      ], { duration: 700, easing: 'cubic-bezier(.5,.05,.4,1)' });
      anim.onfinish = () => {
        vol.remove();
        document.querySelectorAll('.pastille-nombre, .barre-panier__total').forEach((el) => {
          el.classList.remove('rebond');
          void el.offsetWidth;
          el.classList.add('rebond');
        });
      };
    });
  }, true);
}

/* ---------- cadran des horaires ---------- */
function cadran(horaires) {
  const lune = document.getElementById('cadran-lune');
  const figure = lune?.closest('.cadran');
  if (!lune) return;
  const CX = 200, CY = 220, R = 160;
  const { ouverture, fermeture } = horaires;
  const toujours = ouverture === 0 && fermeture >= 24;
  const duree = (((fermeture - ouverture) % 24) + 24) % 24 || 24;
  const point = (t, rayon = R) => {
    const a = Math.PI * (1 - t);
    return [CX + rayon * Math.cos(a), CY - rayon * Math.sin(a)];
  };

  const grad = figure.querySelector('.cadran__graduations');
  const heures = figure.querySelector('.cadran__heures');
  for (let i = 0; i <= duree; i += 1) {
    const [x1, y1] = point(i / duree, R - 7);
    const [x2, y2] = point(i / duree, R + 1);
    const l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', x1.toFixed(1)); l.setAttribute('y1', y1.toFixed(1));
    l.setAttribute('x2', x2.toFixed(1)); l.setAttribute('y2', y2.toFixed(1));
    grad.append(l);
    if (!toujours && i % 2 === 0 && duree <= 14) {
      const [tx, ty] = point(i / duree, R + 24);
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', tx.toFixed(1)); t.setAttribute('y', (ty + 4).toFixed(1));
      t.textContent = `${(ouverture + i) % 24} h`;
      heures.append(t);
    }
  }

  const fraction = () => {
    const { h, m } = heureParis();
    return ((((h + m / 60) - ouverture) % 24 + 24) % 24) / duree;
  };
  const placer = (t) => {
    const [x, y] = point(Math.min(1, Math.max(0, t)));
    lune.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  };

  const etat = document.getElementById('nuit-etat');
  const reste = document.getElementById('nuit-reste');
  const formater = (min) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
  let vu = false;
  function maj() {
    const ouvert = estOuvert(horaires);
    const { h, m } = heureParis();
    const maintenant = h * 60 + m;
    figure.classList.toggle('cadran--ferme', !ouvert);
    if (toujours) {
      etat.textContent = 'Ouvert (démo)';
      reste.textContent = '';
    } else {
      etat.textContent = ouvert ? `Ouvert maintenant, jusqu'à ${fermeture} h.` : `Fermé pour le moment, ouverture à ${ouverture} h.`;
      const cible = (ouvert ? fermeture : ouverture) * 60;
      const diff = (((cible - maintenant) % 1440) + 1440) % 1440;
      reste.textContent = ouvert ? `Dernières commandes dans ${formater(diff)}. Livraison en moins de 30 minutes.` : `Ouverture dans ${formater(diff)}. Vous pouvez déjà préparer votre panier.`;
    }
    if (vu) placer(ouvert ? fraction() : 0);
  }
  placer(0);
  maj();
  setInterval(maj, 30_000);
  aLaVue(figure, () => {
    vu = true;
    const cible = estOuvert(horaires) ? fraction() : 0;
    animer('lune', 0, cible, 2600, placer);
  });
}

/* ---------- trajet du livreur ---------- */
const ORDRE = ['Draguignan', 'Trans-en-Provence', 'Le Muy', 'Sainte-Maxime', 'Roquebrune-sur-Argens', 'Saint-Aygulf', 'Puget-sur-Argens', 'Fréjus', 'Fréjus-Plage', 'Saint-Raphaël', 'Boulouris', 'Agay'];
const echapper = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function trajet(catalogue) {
  const figure = document.getElementById('trajet');
  const select = document.getElementById('ville-catalogue');
  if (!figure) return;
  const { zones, boutique } = catalogue;
  const noms = ORDRE.filter((n) => zones.some((z) => z.ville === n));
  zones.forEach((z) => { if (!noms.includes(z.ville)) noms.push(z.ville); });
  const X0 = 60, X1 = 900, Y = 140;
  const pas = noms.length > 1 ? (X1 - X0) / (noms.length - 1) : 0;
  const x = (nom) => X0 + noms.indexOf(nom) * pas;
  const hub = noms.includes('Fréjus') ? 'Fréjus' : noms[0];

  const groupe = document.getElementById('trajet-arrets');
  groupe.innerHTML = `<rect id="trajet-lueur" x="${x(hub)}" y="${Y - 1.4}" width="0" height="2.8" rx="1.4" fill="#f1d391"/>` + noms.map((n) => {
    const z = zones.find((v) => v.ville === n);
    const classe = `arret${n === hub ? ' hub' : ''}${z?.sur_demande ? ' demande' : ''}`;
    return `<g class="${classe}" data-ville="${echapper(n)}" role="button" tabindex="0" aria-pressed="false" aria-label="Livraison à ${echapper(n)}" transform="translate(${x(n).toFixed(1)} ${Y})">
      <rect class="zone-tactile" x="-30" y="-72" width="60" height="96"/>
      <circle class="onde" r="6"/><circle class="point" r="${n === hub ? 7 : 4.5}"/>
      <text transform="translate(9 -15) rotate(-32)">${echapper(n)}</text></g>`;
  }).join('');
  const lueur = document.getElementById('trajet-lueur');
  const moto = document.getElementById('trajet-moto');
  const legende = document.getElementById('trajet-legende');
  const defaut = legende.textContent;
  let position = x(hub);
  const svg = figure.querySelector('svg');
  const etroit = matchMedia('(max-width: 47.99em)');
  const poser = (px, sens) => {
    position = px;
    moto.setAttribute('transform', `translate(${px.toFixed(1)} ${Y + 30}) scale(${sens * 1.7} 1.7)`);
    // sur petit écran, le cadre suit le livreur au lieu de tout rétrécir
    if (etroit.matches) svg.setAttribute('viewBox', `${Math.min(480, Math.max(0, px - 240)).toFixed(1)} 0 480 220`);
    else svg.setAttribute('viewBox', '0 0 960 220');
  };
  poser(position, 1);

  function aller(nom) {
    const z = zones.find((v) => v.ville === nom);
    groupe.querySelectorAll('.arret').forEach((g) => {
      g.classList.toggle('actif', g.dataset.ville === nom);
      g.setAttribute('aria-pressed', String(g.dataset.ville === nom));
    });
    document.querySelectorAll('#liste-zones .zone').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ville === nom)));
    if (!z) {
      legende.textContent = defaut;
      lueur.setAttribute('width', '0');
      animer('moto', position, x(hub), 900, (v) => poser(v, 1));
      return;
    }
    const cible = x(nom);
    const sens = cible < x(hub) ? -1 : 1;
    const min = enCentimes(z.minimum ?? boutique.commande_minimum ?? 0);
    legende.textContent = `${nom} : ${z.sur_demande ? 'sur demande, selon les livreurs' : boutique.delai}${min ? ` · minimum ${euros(min)}` : ''}${z.frais > 0 ? ` · livraison ${euros(enCentimes(z.frais))}` : ' · livraison offerte'}`;
    const depart = position;
    animer('moto', depart, cible, 1500, (v) => {
      poser(v, sens);
      const a = Math.min(x(hub), v);
      lueur.setAttribute('x', a.toFixed(1));
      lueur.setAttribute('width', Math.abs(v - x(hub)).toFixed(1));
    });
  }

  let vu = false;
  if (select) select.addEventListener('change', () => { if (vu) aller(select.value); });
  aLaVue(figure, () => { vu = true; if (select?.value) aller(select.value); });

  // un arrêt ou une commune de la liste choisit la commune : même effet que le sélecteur du catalogue et du tiroir
  const choisir = (nom) => {
    vu = true;
    if (select) { select.value = nom; select.dispatchEvent(new Event('change', { bubbles: true })); }
    else aller(nom);
  };
  groupe.addEventListener('click', (e) => { const g = e.target.closest('.arret'); if (g) choisir(g.dataset.ville); });
  groupe.addEventListener('keydown', (e) => {
    const g = e.target.closest('.arret');
    if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choisir(g.dataset.ville); }
  });
  document.getElementById('liste-zones')?.addEventListener('click', (e) => { const b = e.target.closest('.zone'); if (b) choisir(b.dataset.ville); });
}

export function monterMouvement({ catalogue, tiroir }) {
  raccourcis();
  refaire(catalogue, tiroir);
  pointeur();
  envol();
  cadran(catalogue.boutique.horaires);
  trajet(catalogue);
}
