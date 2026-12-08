// Gestion des villes détaillées : charge la ville courante et ses voisines (photo, relief fin, bâtiments,
// palmiers, pins, bateaux), libère les autres. Un seul chargement à la fois ; aucun blocage du défilement.
import { preparerVille, STRIDE_BATI, STRIDE_INST } from './ville-geo.js';

const RAYON_CHARGE = 1.25;      // en étapes : on charge à cette distance…
const RAYON_GARDE = 1.75;       // …et on libère au-delà de celle-ci

export function creerVilles(gl, donnees, base, meshes, { mobile = false } = {}) {
  let index = null;
  const actives = new Map();     // id → ville montée
  let enCours = null;
  let echecs = new Set();
  let worker = null;
  let attente = null;

  const routeT = {
    n: donnees.route.n, x: donnees.route.x, z: donnees.route.z, alt: donnees.route.alt,
    s: donnees.route.s, lampe: donnees.route.lampe,
  };
  const pontons = donnees.digues.filter((d) => d.type === 'pier').map((d) => ({ type: d.type, pts: d.pts }));

  function ouvrirWorker() {
    if (worker || typeof Worker !== 'function') return;
    try {
      worker = new Worker(new URL('./ville-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => { attente?.(data); attente = null; };
      worker.onerror = () => { worker = null; attente?.({ repli: true }); attente = null; };
    } catch { worker = null; }
  }

  async function preparer(ville) {
    const msg = { base, ville, route: routeT, digues: pontons, mobile };
    ouvrirWorker();
    if (worker) {
      const reponse = await new Promise((resoudre) => { attente = resoudre; worker.postMessage(msg); });
      if (reponse.erreur) throw new Error(reponse.erreur);
      if (reponse.res) return reponse.res;
    }
    return (await preparerVille(msg)).res;     // sans worker : sur le fil principal
  }

  function tamponInst(t) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, t, gl.STATIC_DRAW);
    return b;
  }

  function vaoInst(mesh, b, n) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.tampon);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, STRIDE_INST, 0); gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, STRIDE_INST, 16); gl.vertexAttribDivisor(4, 1);
    gl.bindVertexArray(null);
    return { vao, n, tampon: b, sommets: mesh.n };
  }

  function monter(ville, r) {
    const v = { id: ville.id, nom: ville.nom, rect: ville.rect, debut: performance.now(), res: [] };
    const { relief, ortho, bati } = r;
    // relief fin : R16F est filtrable en WebGL2
    v.mnt = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, v.mnt);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const rg = new Float32Array(relief.L * relief.H * 2);
    for (let i = 0, n = relief.L * relief.H; i < n; i++) { rg[i * 2] = relief.hauteurs[i]; rg[i * 2 + 1] = relief.ecume[i]; }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, relief.L, relief.H, 0, gl.RG, gl.FLOAT, rg);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // photo aérienne, avec mipmaps
    v.ortho = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, v.ortho);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ortho);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const ani = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ani) gl.texParameterf(gl.TEXTURE_2D, ani.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(ani.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    ortho.close?.();
    // bâtiments
    v.vao = gl.createVertexArray();
    gl.bindVertexArray(v.vao);
    const bs = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bs);
    gl.bufferData(gl.ARRAY_BUFFER, bati.sommets, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE_BATI, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, STRIDE_BATI, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, STRIDE_BATI, 16);
    const bi = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bi);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bati.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    v.tampons = [bs, bi];
    v.plages = bati.plages;
    v.nIndices = bati.indices.length;
    // instances
    v.inst = [];
    for (const [cle, t] of [['palmier', r.palmiers], ['pin', r.pins], ['bateau', r.bateaux]]) {
      if (!t.length) continue;
      const b = tamponInst(t);
      v.tampons.push(b);
      v.inst.push({ cle, ...vaoInst(meshes[cle], b, t.length / 6) });
    }
    // relief fin aussi disponible pour la caméra
    v.relief = relief;
    return v;
  }

  function liberer(v) {
    gl.deleteTexture(v.mnt); gl.deleteTexture(v.ortho);
    gl.deleteVertexArray(v.vao);
    v.inst.forEach((i) => gl.deleteVertexArray(i.vao));
    v.tampons.forEach((b) => gl.deleteBuffer(b));
  }

  function suivante(u) {
    if (!index) return null;
    let meilleure = null, dm = RAYON_CHARGE;
    index.villes.forEach((ville, k) => {
      if (actives.has(ville.id) || echecs.has(ville.id)) return;
      const d = Math.abs(k - u);
      if (d <= dm) { dm = d; meilleure = ville; }
    });
    return meilleure;
  }

  return {
    async initialiser() {
      const r = await fetch(`${base}villes/villes.json`);
      if (!r.ok) throw new Error('villes.json');
      index = await r.json();
      return index;
    },
    get index() { return index; },
    get actives() { return [...actives.values()]; },
    get stable() { return !!index && !enCours && !suivante(this.dernierU ?? 0); },
    dernierU: 0,
    /** À appeler à chaque image : lance ou libère selon la position sur le parcours (0..6). */
    maj(u) {
      this.dernierU = u;
      if (!index) return;
      index.villes.forEach((ville, k) => {
        const v = actives.get(ville.id);
        if (v && Math.abs(k - u) > RAYON_GARDE) { liberer(v); actives.delete(ville.id); }
      });
      if (enCours) return;
      const ville = suivante(u);
      if (!ville) return;
      enCours = ville.id;
      preparer(ville).then((res) => {
        if (gl.isContextLost()) return;
        actives.set(ville.id, monter(ville, res));
      }).catch((e) => {
        console.warn(`Littoral : ${ville.nom} indisponible`, e);
        echecs.add(ville.id);
      }).finally(() => { enCours = null; });
    },
    /** Les deux villes montées les plus proches de (x, z), pour les textures du terrain. */
    plusProches(x, z) {
      return [...actives.values()]
        .map((v) => ({ v, d: Math.hypot((v.rect.x0 + v.rect.x1) / 2 - x, (v.rect.z0 + v.rect.z1) / 2 - z) }))
        .sort((a, b) => a.d - b.d).slice(0, 2).map((e) => e.v);
    },
    /** Altitude fine à (x, z) si une ville la couvre, sinon -1. */
    altitude(x, z) {
      for (const v of actives.values()) {
        const r = v.rect, { hauteurs, L, H, cell } = v.relief;
        if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue;
        const i = Math.min(L - 1, Math.floor((x - r.x0) / cell)), j = Math.min(H - 1, Math.floor((r.z1 - z) / cell));
        return hauteurs[j * L + i];
      }
      return -1;
    },
    /** Après une perte de contexte : tout est à remonter, on repart de zéro. */
    oublier() { actives.clear(); enCours = null; worker?.terminate(); worker = null; attente = null; },
    detruire() { worker?.terminate(); worker = null; if (!gl.isContextLost()) actives.forEach(liberer); actives.clear(); },
  };
}
