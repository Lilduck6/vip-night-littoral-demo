// Éléments communs à toutes les pages : statut d'ouverture, vérification d'âge, apparition au défilement.
import { estOuvert, libelleStatut } from './horaires.js';

const CLE_MAJEUR = 'vns-majeur';

export async function chargerCatalogue() {
  const rep = await fetch('/produits.json');
  if (!rep.ok) throw new Error('catalogue');
  return rep.json();
}

export function afficherStatut(horaires) {
  document.querySelectorAll('[data-statut]').forEach((el) => {
    const ouvert = estOuvert(horaires);
    el.dataset.ouvert = String(ouvert);
    el.textContent = horaires.ouverture === 0 && horaires.fermeture >= 24 ? 'Ouvert (démo)' : libelleStatut(horaires);
  });
}

export function verifierMajeur() {
  const dialogue = document.getElementById('age');
  if (!dialogue) return;
  let ok = false;
  try { ok = localStorage.getItem(CLE_MAJEUR) === '1'; } catch { /* navigation privée */ }
  if (ok) return;

  dialogue.addEventListener('cancel', (e) => e.preventDefault()); // Échap ne contourne pas la vérification
  dialogue.showModal();
  document.getElementById('age-oui').addEventListener('click', () => {
    try { localStorage.setItem(CLE_MAJEUR, '1'); } catch { /* ignoré */ }
    dialogue.close();
  });
  document.getElementById('age-non').addEventListener('click', () => {
    dialogue.querySelector('[data-age-question]').hidden = true;
    dialogue.querySelector('[data-age-refus]').hidden = false;
  });
}

export function apparitions() {
  const els = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    els.forEach((e) => e.classList.add('visible'));
    return;
  }
  const obs = new IntersectionObserver((entrees) => {
    for (const e of entrees) if (e.isIntersecting) { e.target.classList.add('visible'); obs.unobserve(e.target); }
  }, { rootMargin: '0px 0px -8% 0px' });
  els.forEach((e) => obs.observe(e));
}

export function demarrerPage() {
  apparitions();
  chargerCatalogue().then((c) => afficherStatut(c.boutique.horaires)).catch(() => {});
}
