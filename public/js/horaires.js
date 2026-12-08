// Ouvert de `ouverture` h à `fermeture` h (le lendemain), heure de Paris.

export function heureParis(date = new Date()) {
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris', hour: 'numeric', minute: 'numeric', hour12: false,
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour').value) % 24;
  const m = Number(parts.find((p) => p.type === 'minute').value);
  return { h, m };
}

export function estOuvert(horaires, date = new Date()) {
  const { h } = heureParis(date);
  const { ouverture, fermeture } = horaires;
  return ouverture > fermeture
    ? h >= ouverture || h < fermeture
    : h >= ouverture && h < fermeture;
}

export function libelleStatut(horaires, date = new Date()) {
  return estOuvert(horaires, date)
    ? `Ouvert jusqu'à ${horaires.fermeture} h`
    : `Fermé · ouvre à ${horaires.ouverture} h`;
}
