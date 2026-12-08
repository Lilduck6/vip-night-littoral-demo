// Scène WebGL2 du « Littoral » : le bord de mer réel de Sainte-Maxime à Agay, vu depuis la route.
// creerScene(canvas) → { definir(etat), pause(), reprendre(), detruire(), qualite, etape, noms, prete }
// Lance une Error si WebGL2 (ou la compilation) échoue : l'appelant bascule alors sur le repli CSS.
// Passes : (1) ciel + mer, (2) terrain réel, route, solides, lueurs (tampon 8 bits avec profondeur),
// (3) composition plein écran (réflexions, bloom, or liquide, grain).
import * as SH from './shaders.js';
import { base, vue, perspective, multiplier, angleVers, borne, lisse } from './maths.js';
import { grilleTerrain, ruban, LARGEUR_ROUTE, palmier, pin, bateau } from './maillages.js';
import { chargerDonnees } from './donnees.js';
import { construireDecor, grandeRoue, HAUTEUR_ROUE } from './decor.js';
import { creerVilles } from './villes.js';

const DONNEES = new URL('../../assets/littoral/', import.meta.url).href;

const MOBILE = typeof matchMedia === 'function' && matchMedia('(max-width: 700px)').matches;
const QUALITE_DEPART = MOBILE ? 0.75 : 0.9;
const QUALITE_MIN = 0.45;
const PAS_QUALITE = 0.1;
const DPR_MAX = 1.5;
const SEUIL_MS = 24;
const FENETRE = 30;
const SAUT_MS = 250;

const NA = MOBILE ? 340 : 480, NR = MOBILE ? 230 : 320;   // grille polaire du terrain
const R_MIN = 2, R_MAX = 50000;
const HAUTEUR_OEIL = 1.45;                // l'œil du livreur au-dessus de la chaussée (m)
const PENTE_BASE = -4 * Math.PI / 180;
// coup d'œil vers un repère à l'approche de chaque ville (degrés, + = vers la mer, à droite)
const REGARD = { 'sainte-maxime': 20, 'saint-aygulf': 8, frejus: 6, 'saint-raphael': 10, boulouris: 8, 'le-dramont': 16, agay: -4 };
// vue de drone à chaque ville : h = altitude au-dessus de la route, mer = décalage côté mer (à droite du sens de marche),
// av = décalage le long de la route, cible = lieu réel (villes.json) ou point relatif { av, mer, y } à regarder
const PLANS = {
  // points de vue placés d'après la photo aérienne : oeil et cible en coordonnées locales (x est, z nord)
  'sainte-maxime': { oeil: [10998, 10862], h: 34, cible: { xz: [10880, 11230], y: 8 }, fov: 40 },
  'saint-aygulf': { oeil: [17943, 21684], h: 60, cible: { xz: [17554, 20955], y: 0 }, fov: 50 },
  frejus: { h: 36, mer: 240, av: -320, cible: { av: 360, mer: -130, y: 8 } },
  'saint-raphael': { oeil: [20210, 24320], h: 20, cible: { xz: [20470, 24470], y: 20 }, fov: 36 },
  boulouris: { h: 30, mer: 190, av: -200, cible: { av: 380, mer: -60, y: 8 } },
  'le-dramont': { h: 40, mer: 150, av: -120, cible: { lieu: 'tour-ile-d-or', y: 10 } },
  agay: { h: 34, mer: 200, av: -340, cible: { av: 260, mer: -120, y: 10 } },
};

const lisseJs = (a, b, x) => lisse(borne((x - a) / (b - a), 0, 1));
const LIN = (r, g, b) => [r ** 2.2, g ** 2.2, b ** 2.2];
const AMBRE = LIN(0.96, 0.62, 0.34), CHAMP_CL = LIN(0.945, 0.827, 0.569), LUNE = LIN(0.62, 0.6, 0.55);

function compiler(gl, type, source) {
  const s = gl.createShader(type);
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const journal = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Littoral : compilation du shader impossible\n${journal}`);
  }
  return s;
}

function programme(gl, vs, fs, attributs, uniformes) {
  const a = compiler(gl, gl.VERTEX_SHADER, vs), b = compiler(gl, gl.FRAGMENT_SHADER, fs);
  const p = gl.createProgram();
  gl.attachShader(p, a); gl.attachShader(p, b);
  attributs.forEach((nom, i) => gl.bindAttribLocation(p, i, nom));
  gl.linkProgram(p);
  gl.deleteShader(a); gl.deleteShader(b);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    const journal = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error(`Littoral : édition des liens impossible\n${journal}`);
  }
  const u = {};
  for (const nom of uniformes) u[nom] = gl.getUniformLocation(p, nom);
  return { p, u };
}

const nombre = (v, defaut, min, max) =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : defaut);

export function creerScene(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') throw new Error('Littoral : canvas manquant');
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'default',
  });
  if (!gl) throw new Error('Littoral : WebGL2 indisponible');

  let R = null;                         // ressources GPU
  let donnees = null;                   // données du littoral (null tant que non chargées)
  let decor = null;
  let villes = null, lieux = null;
  let roueLieu = null;
  let drone = 0;
  const etat = { heure: 0, avance: 0, lumiere: 1, vague: 0, px: 0, py: 0, progres: 0 };
  let qualite = QUALITE_DEPART;
  let largeurCss = canvas.clientWidth, hauteurCss = canvas.clientHeight;
  let raf = 0, enPause = false, perdu = false, detruit = false;
  const origine = performance.now();
  let cumulPause = 0, debutPause = 0, derniere = 0, somme = 0, instantPrecedent = 0;
  const intervalles = [];
  let cap = null, instantPret = -1, etapeCourante = 0, nBatis = 0;
  let xRouge = 0;

  /* ---------- ressources GPU ---------- */
  function monterCommun() {
    const prog = {
      ciel: programme(gl, SH.SOMMET_PLEIN, SH.CIEL, [], ['u_res', 'u_t', 'u_heure', 'u_horizon', 'u_lacet', 'u_tanv', 'u_oeil', 'u_av', 'u_dr', 'u_hc']),
      terrain: programme(gl, SH.TERRAIN_VS, SH.TERRAIN_FS, ['a_g'],
        ['u_vp', 'u_oeil', 'u_cap', 'u_ouv', 'u_rmin', 'u_rmax', 'u_mnt', 'u_lum', 'u_grille', 'u_lumDir', 'u_lumCol', 'u_av', 'u_heure', 'u_fondu', 'u_xRouge', 'u_t']),
      route: programme(gl, SH.ROUTE_VS, SH.ROUTE_FS, ['a_pos', 'a_c'], ['u_vp', 'u_oeil', 'u_av', 'u_dr', 'u_heure', 'u_largeur']),
      solide: programme(gl, SH.SOLIDE_VS, SH.SOLIDE_FS, ['a_pos', 'a_n', 'a_c'], ['u_vp', 'u_oeil', 'u_lumDir', 'u_lumCol', 'u_heure', 'u_t']),
      lueur: programme(gl, SH.LUEUR_VS, SH.LUEUR_FS, ['a_coin', 'a_pos', 'a_col'], ['u_vp', 'u_dr', 'u_hc', 'u_t']),
      bati: programme(gl, SH.BATI_VS, SH.BATI_FS, ['a_pos', 'a_n', 'a_c'], ['u_vp', 'u_oeil', 'u_lumDir', 'u_lumCol', 'u_heure', 'u_t', 'u_fondu', 'u_ortho', 'u_rect']),
      inst: programme(gl, SH.INST_VS, SH.INST_FS, ['a_pos', 'a_n', 'a_part', 'a_i0', 'a_i1'], ['u_vp', 'u_t', 'u_oeil', 'u_lumDir', 'u_lumCol', 'u_heure', 'u_fondu']),
      roue: programme(gl, SH.ROUE_VS, SH.SOLIDE_FS, ['a_pos', 'a_n', 'a_c'], ['u_vp', 'u_moyeu', 'u_angle', 'u_sol', 'u_oeil', 'u_lumDir', 'u_lumCol', 'u_heure', 'u_t']),
      roueLueur: programme(gl, SH.ROUE_LUEUR_VS, SH.LUEUR_FS, ['a_coin', 'a_pos', 'a_col'], ['u_vp', 'u_dr', 'u_hc', 'u_moyeu', 'u_angle', 'u_t']),
      post: programme(gl, SH.SOMMET_PLEIN, SH.POST, [], ['u_scene', 'u_res', 'u_t', 'u_heure', 'u_lumiere', 'u_vague', 'u_horizon', 'u_p', 'u_drone']),
    };
    for (const nom of ['u_mntA', 'u_mntB', 'u_ortA', 'u_ortB', 'u_rectA', 'u_rectB']) prog.terrain.u[nom] = gl.getUniformLocation(prog.terrain.p, nom);
    const videR = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, videR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, 1, 1, 0, gl.RG, gl.FLOAT, new Float32Array([0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const videC = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, videC);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    R = { prog, vide: gl.createVertexArray(), fbo: null, tex: null, prof: null, fw: 0, fh: 0, geo: null, videR, videC };
  }

  function tampon(cible, donneesTab) {
    const b = gl.createBuffer();
    gl.bindBuffer(cible, b);
    gl.bufferData(cible, donneesTab, gl.STATIC_DRAW);
    return b;
  }

  function monterGeometrie() {
    if (!donnees || !R) return;
    const geo = {};
    // terrain
    const gt = grilleTerrain(NA, NR);
    geo.terrain = { vao: gl.createVertexArray(), n: gt.indices.length };
    gl.bindVertexArray(geo.terrain.vao);
    tampon(gl.ARRAY_BUFFER, gt.sommets);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    tampon(gl.ELEMENT_ARRAY_BUFFER, gt.indices);
    // route
    const rb = ruban(donnees.route);
    geo.route = { vao: gl.createVertexArray(), n: rb.indices.length };
    gl.bindVertexArray(geo.route.vao);
    tampon(gl.ARRAY_BUFFER, rb.sommets);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    tampon(gl.ELEMENT_ARRAY_BUFFER, rb.indices);
    // solides
    const sol = decor.solides.tableau();
    geo.solides = { vao: gl.createVertexArray(), n: decor.solides.sommets };
    gl.bindVertexArray(geo.solides.vao);
    tampon(gl.ARRAY_BUFFER, sol);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 40, 24);
    // lueurs
    const lu = decor.lueurs.tableau();
    geo.lueurs = { vao: gl.createVertexArray(), n: decor.lueurs.nombre };
    gl.bindVertexArray(geo.lueurs.vao);
    tampon(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    tampon(gl.ARRAY_BUFFER, lu);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(2, 1);
    // maillages instanciés
    const meshes = {};
    for (const [cle, m] of [['palmier', palmier()], ['pin', pin()], ['bateau', bateau()]]) meshes[cle] = { tampon: tampon(gl.ARRAY_BUFFER, m.sommets), n: m.n };
    geo.meshes = meshes;
    // grande roue
    const roue = grandeRoue();
    geo.roue = { vao: gl.createVertexArray(), n: roue.n, lueur: gl.createVertexArray(), nLeds: roue.nLeds };
    gl.bindVertexArray(geo.roue.vao);
    tampon(gl.ARRAY_BUFFER, roue.sommets);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 40, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 40, 24);
    gl.bindVertexArray(geo.roue.lueur);
    tampon(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    tampon(gl.ARRAY_BUFFER, roue.leds);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    // textures du relief
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    geo.mnt = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, geo.mnt);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, donnees.L, donnees.H, 0, gl.RED, gl.FLOAT, donnees.hauteurs);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    geo.lum = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, geo.lum);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, donnees.L, donnees.H, 0, gl.RED, gl.UNSIGNED_BYTE, donnees.lumieres);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    R.geo = geo;
  }

  function monterTampon() {
    if (!R || canvas.width < 2) return;
    if (R.fbo && R.fw === canvas.width && R.fh === canvas.height) return;
    if (R.fbo) { gl.deleteFramebuffer(R.fbo); gl.deleteTexture(R.tex); gl.deleteRenderbuffer(R.prof); }
    R.fw = canvas.width; R.fh = canvas.height;
    R.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, R.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, R.fw, R.fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    R.prof = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, R.prof);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, R.fw, R.fh);
    R.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, R.tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, R.prof);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function dimensionner() {
    const dpr = Math.min(globalThis.devicePixelRatio || 1, DPR_MAX);
    const l = Math.max(1, Math.round(largeurCss * dpr * qualite));
    const h = Math.max(1, Math.round(hauteurCss * dpr * qualite));
    if (canvas.width !== l || canvas.height !== h) { canvas.width = l; canvas.height = h; }
  }

  function oublierMesure() { intervalles.length = 0; somme = 0; derniere = 0; }

  function mesurer(maintenant) {
    if (derniere) {
      const dt = maintenant - derniere;
      if (dt > SAUT_MS) { oublierMesure(); }
      else {
        intervalles.push(dt);
        somme += dt;
        if (intervalles.length > FENETRE) somme -= intervalles.shift();
        if (intervalles.length === FENETRE && somme / FENETRE > SEUIL_MS && qualite > QUALITE_MIN) {
          qualite = Math.max(QUALITE_MIN, Math.round((qualite - PAS_QUALITE) * 100) / 100);
          dimensionner();
          oublierMesure();
        }
      }
    }
    derniere = maintenant;
  }

  /* ---------- parcours : progrès en « étapes » (0 = Sainte-Maxime … 6 = Agay) → abscisse sur la route ---------- */
  function abscisse(u) {
    const route = donnees.route, et = route.etapes;
    if (et.length < 2) return borne(u / 6, 0, 1) * route.longueur;
    u = borne(u, 0, et.length - 1);
    const k = Math.min(et.length - 2, Math.floor(u));
    const f = u - k;
    const fe = f - 0.7 * Math.sin(2 * Math.PI * f) / (2 * Math.PI);     // ralentit à l'approche de chaque ville
    // la route s'arrête à la plage d'Agay : on s'arrête 180 m avant la fin pour garder du ruban devant la caméra
    return Math.min(et[k].s + (et[k + 1].s - et[k].s) * fe, route.longueur - 180);
  }

  function regard(u) {
    const et = donnees.route.etapes;
    let a = 0;
    et.forEach((e, k) => { a += (REGARD[e.id] || 0) * Math.exp(-(((u - k) / 0.22) ** 2)); });
    return a * Math.PI / 180;
  }

  /** Poids de la vue de drone : plein près de la ville, nul à mi-chemin (moto). */
  function poidsDrone(u) {
    const d = Math.abs(u - Math.round(u));
    return 1 - lisseJs(0.1, 0.42, d);
  }

  function repere(s) {
    const route = donnees.route;
    const [x, z, alt] = route.position(s);
    const a = route.position(s - 30), b = route.position(s + 30);
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return { x, z, alt, tx: dx / l, tz: dz / l, rx: dz / l, rz: -dx / l };
  }

  /** Œil et point visé de la vue de drone d'une ville. */
  function planDrone(k, u) {
    const et = donnees.route.etapes[k];
    const p = PLANS[et.id];
    if (!p) return null;
    const route = donnees.route;
    if (p.oeil) {
      // point de vue fixe : la dérive latérale pendant l'escale fait lire les volumes par parallaxe
      const [cx, cz] = p.cible.xz;
      const dx = cx - p.oeil[0], dz = cz - p.oeil[1], l = Math.hypot(dx, dz) || 1;
      const g = (u - k) * 220;
      const ox = p.oeil[0] + (dz / l) * g, oz = p.oeil[1] - (dx / l) * g;
      const sol = Math.max(0, villes?.altitude(ox, oz) ?? -1, donnees.altitudeA(ox, oz));
      const oy = Math.max(p.h, sol + 16);
      const cy = Math.max(0, villes?.altitude(cx, cz) ?? -1, donnees.altitudeA(cx, cz)) + (p.cible.y || 0);
      return { ox, oy, oz, cap: Math.atan2(cx - ox, cz - oz), pente: Math.atan2(cy - oy, Math.hypot(cx - ox, cz - oz)), fov: p.fov };
    }
    // légère dérive le long de la côte pendant l'escale : la parallaxe fait lire les volumes
    const s0 = borne(et.s + p.av + (u - k) * 500, 20, route.longueur - 20);
    const r = repere(s0);
    const ox = r.x + r.rx * p.mer, oz = r.z + r.rz * p.mer;
    const sol = Math.max(0, villes?.altitude(ox, oz) ?? -1, donnees.altitudeA(ox, oz));
    const oy = Math.max(r.alt + p.h, sol + 16);
    let cx, cy, cz;
    const lieu = p.cible.lieu && lieux?.[p.cible.lieu];
    if (lieu?.trouve) {
      cx = lieu.x; cz = lieu.z;
      cy = Math.max(0, villes?.altitude(cx, cz) ?? -1, donnees.altitudeA(cx, cz)) + (p.cible.y || 0);
    } else {
      const rc = repere(borne(et.s + (p.cible.av ?? 300), 20, route.longueur - 20));
      const m = p.cible.mer ?? -100;
      cx = rc.x + rc.rx * m; cz = rc.z + rc.rz * m;
      cy = rc.alt + (p.cible.y || 0);
    }
    return { ox, oy, oz, cap: Math.atan2(cx - ox, cz - oz), pente: Math.atan2(cy - oy, Math.hypot(cx - ox, cz - oz)), fov: p.fov };
  }

  /* ---------- lumières du ciel (mêmes formules que le shader de ciel) ---------- */
  function lumieres(hr, b, tanv, demi, H) {
    const crep = 1 - lisseJs(0, 0.32, hr), aube = lisseJs(0.66, 1, hr), nuit = 1 - lisseJs(0.1, 0.44, Math.abs(hr - 0.5));
    const hl = borne((hr - 0.06) / 0.86, 0, 1);
    const lx = (0.62 + (-0.02 - 0.62) * hr) * demi, ly = H - 0.05 + 0.4 * Math.sin(Math.PI * hl);
    const visLune = lisseJs(H - 0.02, H + 0.05, ly) * (1 - 0.65 * aube);
    const dir = (px, py) => {
      const X = px * 2 * tanv, Y = py * 2 * tanv;
      const v = [b.av[0] + X * b.droite[0] + Y * b.haut[0], b.av[1] + X * b.droite[1] + Y * b.haut[1], b.av[2] + X * b.droite[2] + Y * b.haut[2]];
      const l = Math.hypot(...v);
      return v.map((c) => c / l);
    };
    const sources = [
      { d: dir(-0.1 * demi, H + 0.06), c: AMBRE.map((c) => c * crep * 0.9) },
      { d: dir(0.5 * demi, H + 0.05), c: CHAMP_CL.map((c) => c * aube * 0.8) },
      { d: dir(lx, ly), c: LUNE.map((c) => c * nuit * visLune * 0.55) },
    ];
    const col = [0, 0, 0], dv = [0, 0.001, 0];
    for (const s of sources) {
      const w = s.c[0] * 0.2126 + s.c[1] * 0.7152 + s.c[2] * 0.0722;
      for (let i = 0; i < 3; i++) { col[i] += s.c[i]; dv[i] += s.d[i] * w; }
    }
    const l = Math.hypot(...dv) || 1;
    return { dir: dv.map((c) => c / l), col };
  }

  /* ---------- image ---------- */
  function dessiner(maintenant) {
    if (!R || canvas.width < 2 || canvas.height < 2) return;
    const dt = Math.min(0.1, Math.max(0.001, (maintenant - (instantPrecedent || maintenant)) / 1000));
    instantPrecedent = maintenant;
    monterTampon();
    const L = canvas.width, Ha = canvas.height, aspect = L / Ha;
    const t = (maintenant - origine - cumulPause) / 1000;

    // caméra : la moto sur la route, le drone à l'arrivée dans chaque ville
    let ox = 0, oy = 30, oz = 0, capCam = 1.0, penteCam = PENTE_BASE, fovDrone = 46;
    const pret = !!(R.geo && donnees);
    drone = 0;
    if (pret) {
      const u = borne(etat.progres, 0, donnees.route.etapes.length - 1);
      const s = abscisse(u);
      const [x, z, alt] = donnees.route.position(s);
      const capCible = donnees.route.cap(s) + regard(u);
      cap = cap === null ? capCible : angleVers(cap, capCible, 1 - Math.exp(-dt * 2.5));
      ox = x; oy = alt + HAUTEUR_OEIL; oz = z; capCam = cap;
      etapeCourante = Math.round(u);
      villes?.maj(u);
      const w = poidsDrone(u);
      const plan = w > 0 ? planDrone(etapeCourante, u) : null;
      if (plan) {
        drone = w;
        ox += (plan.ox - ox) * w; oy += (plan.oy - oy) * w; oz += (plan.oz - oz) * w;
        capCam = angleVers(cap, plan.cap, w);
        penteCam = PENTE_BASE + (plan.pente - PENTE_BASE) * w;
        if (plan.fov) fovDrone = plan.fov;
      }
      capCam += etat.px * 0.06;
    }
    // en portrait, on élargit le cadrage du drone pour garder le sujet entier
    const fovD = aspect < 1 ? Math.min(66, fovDrone * 1.45) : fovDrone;
    const fovy = ((aspect < 1 ? 64 : 54) + (fovD - (aspect < 1 ? 64 : 54)) * drone) * Math.PI / 180;
    const tanv = Math.tan(fovy / 2);
    const pente = penteCam + etat.py * 0.035;
    const b = base(capCam, pente);
    const oeil = [ox, oy, oz];
    const vp = multiplier(perspective(fovy, aspect, 0.5 + 2.5 * drone, 70000), vue(oeil, b));
    const horizon = (-Math.tan(pente)) / (2 * tanv);
    const demi = 0.5 * aspect;
    const lum = lumieres(etat.heure, b, tanv, demi, horizon);

    gl.disable(gl.CULL_FACE);
    gl.viewport(0, 0, L, Ha);

    /* passe 1 + 2 : tampon d'image */
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbo);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const { ciel, terrain, route, solide, lueur, post, bati, inst, roue, roueLueur } = R.prog;
    gl.useProgram(ciel.p);
    gl.uniform2f(ciel.u.u_res, L, Ha);
    gl.uniform1f(ciel.u.u_t, t);
    gl.uniform1f(ciel.u.u_heure, etat.heure);
    gl.uniform1f(ciel.u.u_horizon, horizon);
    gl.uniform1f(ciel.u.u_lacet, capCam);
    gl.uniform1f(ciel.u.u_tanv, tanv);
    gl.uniform3fv(ciel.u.u_oeil, oeil);
    gl.uniform3fv(ciel.u.u_av, b.av);
    gl.uniform3fv(ciel.u.u_dr, b.droite);
    gl.uniform3fv(ciel.u.u_hc, b.haut);
    gl.bindVertexArray(R.vide);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (pret) {
      if (instantPret < 0) instantPret = maintenant;
      const fondu = borne((maintenant - instantPret) / 1400, 0, 1);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      // terrain
      const g = R.geo;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, g.mnt);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, g.lum);
      gl.useProgram(terrain.p);
      gl.uniformMatrix4fv(terrain.u.u_vp, false, vp);
      gl.uniform3fv(terrain.u.u_oeil, oeil);
      gl.uniform1f(terrain.u.u_cap, capCam);
      const demiH = Math.atan(tanv * aspect) + 0.25;
      gl.uniform1f(terrain.u.u_ouv, Math.min(demiH, 1.5));
      gl.uniform1f(terrain.u.u_rmin, R_MIN);
      gl.uniform1f(terrain.u.u_rmax, R_MAX);
      gl.uniform1i(terrain.u.u_mnt, 0);
      gl.uniform1i(terrain.u.u_lum, 1);
      gl.uniform4f(terrain.u.u_grille, donnees.L, donnees.H, donnees.cell, donnees.hmax);
      gl.uniform3fv(terrain.u.u_lumDir, lum.dir);
      gl.uniform3fv(terrain.u.u_lumCol, lum.col);
      gl.uniform3fv(terrain.u.u_av, b.av);
      gl.uniform1f(terrain.u.u_heure, etat.heure);
      gl.uniform1f(terrain.u.u_fondu, fondu);
      gl.uniform1f(terrain.u.u_xRouge, xRouge);
      gl.uniform1f(terrain.u.u_t, t);
      // les deux villes détaillées les plus proches : relief fin et photo aérienne
      const proches = villes ? villes.plusProches(ox, oz) : [];
      const presence = (v) => borne((maintenant - v.debut) / 900, 0, 1);
      const rect = (v) => (v ? [v.rect.x0, v.rect.z0, v.rect.x1 - v.rect.x0, presence(v)] : [0, 0, 1, 0]);
      const va = proches[0], vb = proches[1];
      gl.uniform4fv(terrain.u.u_rectA, rect(va));
      gl.uniform4fv(terrain.u.u_rectB, rect(vb));
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, va ? va.mnt : R.videR);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, vb ? vb.mnt : R.videR);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, va ? va.ortho : R.videC);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, vb ? vb.ortho : R.videC);
      gl.uniform1i(terrain.u.u_mntA, 3);
      gl.uniform1i(terrain.u.u_mntB, 4);
      gl.uniform1i(terrain.u.u_ortA, 5);
      gl.uniform1i(terrain.u.u_ortB, 6);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
      gl.bindVertexArray(g.terrain.vao);
      gl.drawElements(gl.TRIANGLES, g.terrain.n, gl.UNSIGNED_INT, 0);
      gl.disable(gl.POLYGON_OFFSET_FILL);

      // route
      gl.useProgram(route.p);
      gl.uniformMatrix4fv(route.u.u_vp, false, vp);
      gl.uniform3fv(route.u.u_oeil, oeil);
      gl.uniform3fv(route.u.u_av, b.av);
      gl.uniform3fv(route.u.u_dr, b.droite);
      gl.uniform1f(route.u.u_heure, etat.heure);
      gl.uniform1f(route.u.u_largeur, LARGEUR_ROUTE);
      gl.bindVertexArray(g.route.vao);
      gl.drawElements(gl.TRIANGLES, g.route.n, gl.UNSIGNED_INT, 0);

      // solides (digues, repères, mâts)
      if (g.solides.n) {
        gl.useProgram(solide.p);
        gl.uniformMatrix4fv(solide.u.u_vp, false, vp);
        gl.uniform3fv(solide.u.u_oeil, oeil);
        gl.uniform3fv(solide.u.u_lumDir, lum.dir);
        gl.uniform3fv(solide.u.u_lumCol, lum.col);
        gl.uniform1f(solide.u.u_heure, etat.heure);
        gl.uniform1f(solide.u.u_t, t);
        gl.bindVertexArray(g.solides.vao);
        gl.drawArrays(gl.TRIANGLES, 0, g.solides.n);
      }

      // bâtiments réels, tuile par tuile : seuls les proches et ceux devant la caméra
      const actives = villes ? villes.actives : [];
      const portee = (MOBILE ? 1900 : 3200) + drone * (MOBILE ? 1300 : 2400);
      const avh = [b.av[0], b.av[2]];
      const lav = Math.hypot(avh[0], avh[1]) || 1;
      nBatis = 0;
      if (actives.length) {
        gl.useProgram(bati.p);
        gl.uniformMatrix4fv(bati.u.u_vp, false, vp);
        gl.uniform3fv(bati.u.u_oeil, oeil);
        gl.uniform3fv(bati.u.u_lumDir, lum.dir);
        gl.uniform3fv(bati.u.u_lumCol, lum.col);
        gl.uniform1f(bati.u.u_heure, etat.heure);
        gl.uniform1f(bati.u.u_t, t);
        gl.uniform1i(bati.u.u_ortho, 7);
        gl.activeTexture(gl.TEXTURE7);
        for (const v of actives) {
          gl.uniform1f(bati.u.u_fondu, presence(v));
          gl.uniform4f(bati.u.u_rect, v.rect.x0, v.rect.z0, v.rect.x1 - v.rect.x0, 0);
          gl.bindTexture(gl.TEXTURE_2D, v.ortho);
          gl.bindVertexArray(v.vao);
          for (const p of v.plages) {
            const cx = (p.x0 + p.x1) / 2 - ox, cz = (p.z0 + p.z1) / 2 - oz;
            const rd = Math.hypot(p.x1 - p.x0, p.z1 - p.z0) / 2;
            const d = Math.hypot(cx, cz);
            if (d - rd > portee) continue;
            if ((cx * avh[0] + cz * avh[1]) / lav < -rd - 40) continue;
            gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, p.off * 4);
            nBatis += p.n;
          }
        }
        // palmiers, pins, bateaux
        gl.useProgram(inst.p);
        gl.uniformMatrix4fv(inst.u.u_vp, false, vp);
        gl.uniform1f(inst.u.u_t, t);
        gl.uniform3fv(inst.u.u_oeil, oeil);
        gl.uniform3fv(inst.u.u_lumDir, lum.dir);
        gl.uniform3fv(inst.u.u_lumCol, lum.col);
        gl.uniform1f(inst.u.u_heure, etat.heure);
        for (const v of actives) {
          gl.uniform1f(inst.u.u_fondu, presence(v));
          for (const i of v.inst) {
            gl.bindVertexArray(i.vao);
            gl.drawArraysInstanced(gl.TRIANGLES, 0, i.sommets, i.n);
          }
        }
      }

      // grande roue
      if (roueLieu && Math.hypot(roueLieu.x - ox, roueLieu.z - oz) < 14000) {
        const sol = Math.max(0, villes?.altitude(roueLieu.x, roueLieu.z) ?? -1, donnees.altitudeA(roueLieu.x, roueLieu.z));
        const moyeu = [roueLieu.x, sol + HAUTEUR_ROUE - 15, roueLieu.z, roueLieu.lacet];
        const angle = t * 0.05;
        gl.useProgram(roue.p);
        gl.uniformMatrix4fv(roue.u.u_vp, false, vp);
        gl.uniform4fv(roue.u.u_moyeu, moyeu);
        gl.uniform1f(roue.u.u_angle, angle);
        gl.uniform1f(roue.u.u_sol, sol);
        gl.uniform3fv(roue.u.u_oeil, oeil);
        gl.uniform3fv(roue.u.u_lumDir, lum.dir);
        gl.uniform3fv(roue.u.u_lumCol, lum.col);
        gl.uniform1f(roue.u.u_heure, etat.heure);
        gl.uniform1f(roue.u.u_t, t);
        gl.bindVertexArray(g.roue.vao);
        gl.drawArrays(gl.TRIANGLES, 0, g.roue.n);
        gl.useProgram(roueLueur.p);
        gl.uniformMatrix4fv(roueLueur.u.u_vp, false, vp);
        gl.uniform3fv(roueLueur.u.u_dr, b.droite);
        gl.uniform3fv(roueLueur.u.u_hc, b.haut);
        gl.uniform4fv(roueLueur.u.u_moyeu, moyeu);
        gl.uniform1f(roueLueur.u.u_angle, angle);
        gl.uniform1f(roueLueur.u.u_t, t);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
        gl.depthMask(false);
        gl.bindVertexArray(g.roue.lueur);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.roue.nLeds);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }

      // lueurs additives
      if (g.lueurs.n) {
        gl.useProgram(lueur.p);
        gl.uniformMatrix4fv(lueur.u.u_vp, false, vp);
        gl.uniform3fv(lueur.u.u_dr, b.droite);
        gl.uniform3fv(lueur.u.u_hc, b.haut);
        gl.uniform1f(lueur.u.u_t, t);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
        gl.depthMask(false);
        gl.bindVertexArray(g.lueurs.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.lueurs.n);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
      gl.disable(gl.DEPTH_TEST);
    }

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, R.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    /* passe 3 : composition */
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, L, Ha);
    gl.useProgram(post.p);
    gl.uniform1i(post.u.u_scene, 2);
    gl.uniform2f(post.u.u_res, L, Ha);
    gl.uniform1f(post.u.u_t, t);
    gl.uniform1f(post.u.u_heure, etat.heure);
    gl.uniform1f(post.u.u_lumiere, etat.lumiere);
    gl.uniform1f(post.u.u_vague, etat.vague);
    gl.uniform1f(post.u.u_horizon, horizon);
    gl.uniform1f(post.u.u_drone, drone);
    gl.uniform2f(post.u.u_p, etat.px, etat.py);
    gl.bindVertexArray(R.vide);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  function image(maintenant) {
    raf = 0;
    if (enPause || perdu || detruit) return;
    if (!observateur && (canvas.clientWidth !== largeurCss || canvas.clientHeight !== hauteurCss)) {
      largeurCss = canvas.clientWidth; hauteurCss = canvas.clientHeight;
      dimensionner();
    }
    mesurer(maintenant);
    dessiner(maintenant);
    raf = requestAnimationFrame(image);
  }
  function demarrer() { if (!raf && !enPause && !perdu && !detruit) raf = requestAnimationFrame(image); }
  function arreter() { if (raf) cancelAnimationFrame(raf); raf = 0; }

  const observateur = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entrees) => {
      const r = entrees[entrees.length - 1].contentRect;
      largeurCss = r.width; hauteurCss = r.height;
      dimensionner();
    })
    : null;
  observateur?.observe(canvas);

  /* ---------- chargement paresseux des données ---------- */
  let promesse = null;
  async function charger() {
    try {
      donnees = await chargerDonnees(DONNEES);
      if (detruit) return;
      villes = creerVilles(gl, donnees, DONNEES, new Proxy({}, { get: (_, cle) => R?.geo?.meshes?.[cle] }), { mobile: MOBILE });
      try {
        const index = await villes.initialiser();
        lieux = index.lieux;
        placerRoue();
      } catch (e) {
        console.warn('Littoral : villes détaillées indisponibles', e);
      }
      if (detruit) return;
      decor = construireDecor(donnees, lieux);
      const et = donnees.route.etapes.find((e) => e.id === 'saint-raphael');
      xRouge = (et ? donnees.route.position(et.s)[0] : donnees.L * donnees.cell * 0.5) - 3000;
      if (R && !perdu) monterGeometrie();
      instantPret = -1;
      console.info('Littoral : relief chargé', donnees.L, '×', donnees.H, 'route', Math.round(donnees.route.longueur), 'm');
    } catch (e) {
      console.warn('Littoral : relief indisponible, ciel et mer seuls', e);
    }
  }

  /** La grande roue face à la mer : son plan suit la direction de la côte. */
  function placerRoue() {
    const l = lieux?.['grande-roue'];
    const r = donnees.route;
    let x, z;
    if (l?.trouve) { x = l.x; z = l.z; } else return;
    let m = 0, dm = 1e12;
    for (let i = 0; i < r.n; i++) { const d = (r.x[i] - x) ** 2 + (r.z[i] - z) ** 2; if (d < dm) { dm = d; m = i; } }
    const a = Math.max(0, m - 3), b = Math.min(r.n - 1, m + 3);
    const lacet = Math.atan2(-(r.z[b] - r.z[a]), r.x[b] - r.x[a]);
    roueLieu = { x, z, lacet };
  }

  function surPerte(e) {
    e.preventDefault();
    perdu = true;
    R = null;
    villes?.oublier();
    arreter();
  }
  function surRestauration() {
    if (detruit) return;
    try {
      monterCommun();
      monterGeometrie();
    } catch (err) {
      console.error(err);
      return;
    }
    perdu = false;
    oublierMesure();
    dimensionner();
    demarrer();
  }
  canvas.addEventListener('webglcontextlost', surPerte);
  canvas.addEventListener('webglcontextrestored', surRestauration);

  monterCommun();
  dimensionner();
  promesse = charger();
  demarrer();

  return {
    definir(e = {}) {
      etat.heure = nombre(e.heure, 0, 0, 1);
      etat.avance = nombre(e.avance, 0, 0, 1e6);
      etat.lumiere = nombre(e.lumiere, 1, 0, 1);
      etat.vague = nombre(e.vague, 0, 0, 1);
      etat.px = nombre(e.px, 0, -1, 1);
      etat.py = nombre(e.py, 0, -1, 1);
      etat.progres = nombre(e.progres, 0, 0, 12);
    },
    pause() {
      if (enPause || detruit) return;
      enPause = true;
      debutPause = performance.now();
      arreter();
    },
    reprendre() {
      if (!enPause || detruit) return;
      cumulPause += performance.now() - debutPause;
      enPause = false;
      oublierMesure();
      instantPrecedent = 0;
      demarrer();
    },
    detruire() {
      if (detruit) return;
      detruit = true;
      arreter();
      observateur?.disconnect();
      canvas.removeEventListener('webglcontextlost', surPerte);
      canvas.removeEventListener('webglcontextrestored', surRestauration);
      villes?.detruire();
      R = null;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
    get qualite() { return qualite; },
    get etape() { return etapeCourante; },
    get noms() { return donnees ? donnees.route.etapes.map((e) => e.nom) : []; },
    get prete() { return !!(donnees && R?.geo); },
    get stable() { return !!villes?.stable; },
    get infos() { return { villes: villes ? villes.actives.map((v) => v.id) : [], triangles: nBatis / 3, drone, lieux: !!lieux }; },
    get chargement() { return promesse; },
  };
}
