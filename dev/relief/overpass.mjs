// Client Overpass séquentiel : serveur principal, secours kumi, reprises avec attente croissante.
import { UA, pause } from './zone.mjs';

const SERVEURS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
let derniere = 0;

export async function overpass(requete, essais = 6) {
  let err;
  for (let i = 0; i < essais; i++) {
    const url = SERVEURS[i % 2 === 0 || i > 3 ? 0 : 1];
    const delta = Date.now() - derniere;
    if (delta < 1500) await pause(1500 - delta);
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: 'data=' + encodeURIComponent(requete),
      });
      derniere = Date.now();
      const txt = await r.text();
      if (r.ok) {
        const j = JSON.parse(txt);
        if (j.remark && /runtime error|timed out|out of memory/i.test(j.remark)) throw new Error('Overpass : ' + j.remark);
        return j;
      }
      err = new Error(`HTTP ${r.status} ${url} ${txt.slice(0, 120).replace(/\s+/g, ' ')}`);
    } catch (e) { derniere = Date.now(); err = e; }
    console.log(`  Overpass échec (${i + 1}/${essais}) : ${err.message.slice(0, 140)}`);
    await pause(5000 * (i + 1));
  }
  throw err;
}
