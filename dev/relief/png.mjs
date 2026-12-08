// Encodeur PNG RGB 8 bits maison (sans alpha), filtre choisi par ligne (somme minimale des |valeurs| signées).
import zlib from 'node:zlib';

const TABLE = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function bloc(type, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

// rgb : Buffer/Uint8Array w*h*3. Renvoie un Buffer PNG.
export function encoderPNG(w, h, rgb) {
  const bpp = 3, ls = w * bpp, brut = Buffer.alloc(h * (ls + 1));
  const cand = [0, 1, 2, 3, 4].map(() => Buffer.alloc(ls));
  for (let y = 0; y < h; y++) {
    const cur = y * ls, up = cur - ls;
    for (let i = 0; i < ls; i++) {
      const x = rgb[cur + i], a = i >= bpp ? rgb[cur + i - bpp] : 0, b = y ? rgb[up + i] : 0, c = y && i >= bpp ? rgb[up + i - bpp] : 0;
      cand[0][i] = x; cand[1][i] = (x - a) & 255; cand[2][i] = (x - b) & 255;
      cand[3][i] = (x - ((a + b) >> 1)) & 255; cand[4][i] = (x - paeth(a, b, c)) & 255;
    }
    let meilleur = 0, min = Infinity;
    for (let f = 0; f < 5; f++) { let s = 0; for (let i = 0; i < ls; i++) { const v = cand[f][i]; s += v < 128 ? v : 256 - v; } if (s < min) { min = s; meilleur = f; } }
    brut[y * (ls + 1)] = meilleur; cand[meilleur].copy(brut, y * (ls + 1) + 1);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloc('IHDR', ihdr), bloc('IDAT', zlib.deflateSync(brut, { level: 9 })), bloc('IEND', Buffer.alloc(0))]);
}
