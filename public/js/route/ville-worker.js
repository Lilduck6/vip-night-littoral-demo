// Fil de calcul : prépare une ville sans bloquer le défilement.
import { preparerVille } from './ville-geo.js';

self.onmessage = async ({ data }) => {
  try {
    const { res, transferts } = await preparerVille(data);
    self.postMessage({ id: data.ville.id, res }, transferts);
  } catch (e) {
    self.postMessage({ id: data.ville.id, erreur: String(e?.message || e) });
  }
};
