// Parcours : lie le défilement de l'accueil à la scène WebGL (route de nuit, or liquide).
// Chaque section porte data-heure (0 = 18 h … 1 = 6 h) et data-lumiere ; la progression est lissée.
// Sans WebGL2, en mouvement réduit ou en économie de données : repli statique (html.route-repli).
const html = document.documentElement;
const reduit = matchMedia('(prefers-reduced-motion: reduce)').matches;
const economie = Boolean(navigator.connection?.saveData) || (navigator.deviceMemory && navigator.deviceMemory <= 2);

const borne = (x, a, b) => Math.min(b, Math.max(a, x));
const lisse = (t) => t * t * (3 - 2 * t);
const DUREE_VAGUE = 700;

/* ---------- moto dans l'en-tête : suit la lecture sur la barre de progression ---------- */
function moto() {
  const entete = document.querySelector('.entete');
  if (!entete) return;
  let attente = false;
  const maj = () => {
    attente = false;
    const reste = document.documentElement.scrollHeight - innerHeight;
    entete.style.setProperty('--prog', reste > 0 ? borne(scrollY / reste, 0, 1).toFixed(4) : '0');
  };
  addEventListener('scroll', () => { if (!attente) { attente = true; requestAnimationFrame(maj); } }, { passive: true });
  addEventListener('resize', maj);
  maj();
}

/* ---------- repères : une ancre de défilement par section ---------- */
function lireAnnees() {
  const reste = Math.max(0, document.documentElement.scrollHeight - innerHeight);
  const points = [...document.querySelectorAll('[data-heure]')].filter((el) => el.offsetParent !== null || getComputedStyle(el).display !== 'none').map((el) => ({
    // une escale est atteinte quand elle remplit l'écran ; les autres sections, à 30 % du haut
    y: borne(el.getBoundingClientRect().top + scrollY - (el.classList.contains('escale') ? 0 : 0.3) * innerHeight, 0, reste),
    heure: Number(el.dataset.heure),
    lumiere: el.dataset.lumiere === undefined ? 1 : Number(el.dataset.lumiere),
    etape: el.dataset.etape === undefined ? 0 : Number(el.dataset.etape),
  }));
  points.sort((a, b) => a.y - b.y);
  return points;
}

function echantillon(points, y) {
  if (!points.length) return { heure: 0, lumiere: 1, etape: 0, indice: 0 };
  if (y <= points[0].y) return { ...points[0], indice: 0 };
  for (let i = 1; i < points.length; i++) {
    if (y <= points[i].y) {
      const a = points[i - 1], b = points[i];
      const t = b.y === a.y ? 1 : lisse(borne((y - a.y) / (b.y - a.y), 0, 1));
      return { heure: a.heure + (b.heure - a.heure) * t, lumiere: a.lumiere + (b.lumiere - a.lumiere) * t, etape: a.etape + (b.etape - a.etape) * t, indice: t > 0.5 ? i : i - 1 };
    }
  }
  const d = points[points.length - 1];
  return { heure: d.heure, lumiere: d.lumiere, etape: d.etape, indice: points.length - 1 };
}

/* ---------- légende : nom de la ville où roule le livreur (texte réel, annoncé poliment) ---------- */
let derniereVille = '';
function legende(scene) {
  const el = document.getElementById('legende-ville');
  if (!el) return;
  const noms = scene.noms;
  const nom = noms.length ? noms[scene.etape] || '' : '';
  if (nom === derniereVille) return;
  derniereVille = nom;
  el.classList.remove('visible');
  if (!nom) { el.textContent = ''; return; }
  // relance de l'animation d'entrée : le texte change après le retrait de la classe
  requestAnimationFrame(() => { el.textContent = nom; el.classList.add('visible'); });
}

export async function monterRoute() {
  moto();
  const canvas = document.getElementById('route');
  if (!canvas) return;
  if (reduit || economie) { html.classList.add('route-repli'); return; }

  let scene;
  try {
    const { creerScene } = await import('./scene.js');
    scene = creerScene(canvas);
  } catch (e) {
    html.classList.add('route-repli');
    return;
  }
  html.classList.add('route-actif');

  let points = lireAnnees();
  const relire = () => { points = lireAnnees(); };
  addEventListener('resize', relire);
  // le catalogue change de hauteur quand il se charge ou qu'on filtre
  new ResizeObserver(relire).observe(document.getElementById('contenu') || document.body);

  const etat = { heure: 0, avance: 0, lumiere: 1, vague: 0, px: 0, py: 0, progres: 0 };
  let cible = { px: 0, py: 0 }, yLisse = scrollY, indice = -1, debutVague = -1, derniere = performance.now();
  let actif = true, trame = 0;

  addEventListener('pointermove', (e) => {
    cible.px = (e.clientX / innerWidth) * 2 - 1;
    cible.py = 1 - (e.clientY / innerHeight) * 2;
  }, { passive: true });

  function tick(now) {
    trame = 0;
    if (!actif) return;
    const dt = Math.min(0.1, (now - derniere) / 1000);
    derniere = now;
    const k = 1 - Math.exp(-dt * 4);
    yLisse += (scrollY - yLisse) * k;
    const s = echantillon(points, yLisse);
    etat.heure = s.heure;
    etat.lumiere = s.lumiere;
    etat.progres = s.etape;
    etat.avance = yLisse / 520;
    etat.px += (cible.px - etat.px) * (1 - Math.exp(-dt * 3));
    etat.py += (cible.py - etat.py) * (1 - Math.exp(-dt * 3));
    if (s.indice !== indice) {
      if (indice !== -1) debutVague = now;
      indice = s.indice;
    }
    etat.vague = debutVague < 0 ? 0 : borne((now - debutVague) / DUREE_VAGUE, 0, 1);
    if (etat.vague >= 1) { debutVague = -1; etat.vague = 0; }
    scene.definir(etat);
    legende(scene);
    trame = requestAnimationFrame(tick);
  }

  // pauses : onglet caché, vérification d'âge, tiroir de commande
  const dialogues = ['age', 'tiroir'].map((id) => document.getElementById(id)).filter(Boolean);
  function arbitrer() {
    const doit = !document.hidden && !dialogues.some((d) => d.open);
    if (doit === actif) return;
    actif = doit;
    if (actif) { derniere = performance.now(); scene.reprendre(); trame = requestAnimationFrame(tick); }
    else { scene.pause(); cancelAnimationFrame(trame); trame = 0; }
  }
  document.addEventListener('visibilitychange', arbitrer);
  const obs = new MutationObserver(arbitrer);
  dialogues.forEach((d) => obs.observe(d, { attributes: true, attributeFilter: ['open'] }));

  actif = !document.hidden && !dialogues.some((d) => d.open);
  if (!actif) scene.pause();
  else trame = requestAnimationFrame(tick);
}
