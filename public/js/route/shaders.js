// Sources GLSL du « Littoral » : ciel + mer, terrain réel, route, solides, lueurs, composition finale.
// Toutes les couleurs sont calculées en linéaire puis écrites « encodées » (gamma 2,2) dans le tampon d'image ;
// la composition finale décode, ajoute réflexions, bloom, or liquide, grain, puis sort en sRGB.
// Règle : toute base de pow / division qui dépend d'une interpolation est bornée (un NaN noircit l'image).

const ENTETE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

const COMMUN = `
#define PI 3.14159265
#define LIN(r, g, b) pow(vec3(r, g, b), vec3(2.2))

const vec3 ENCRE = LIN(0.051, 0.051, 0.071);
const vec3 CHAMP = LIN(0.851, 0.702, 0.424);
const vec3 CHAMP_CL = LIN(0.945, 0.827, 0.569);
const vec3 OR = LIN(0.95, 0.68, 0.36);
const vec3 AMBRE = LIN(0.96, 0.62, 0.34);
const vec3 SODIUM = LIN(1.0, 0.74, 0.46);
const vec3 ROSE = LIN(0.84, 0.48, 0.42);
const vec3 OCRE = LIN(0.40, 0.15, 0.09);
const vec3 C_HOR = LIN(0.97, 0.63, 0.36);
const vec3 C_MIL = LIN(0.66, 0.36, 0.33);
const vec3 C_HAU = LIN(0.085, 0.07, 0.085);
const vec3 N_HOR = LIN(0.17, 0.125, 0.09);
const vec3 N_MIL = LIN(0.075, 0.068, 0.072);
const vec3 N_HAU = LIN(0.06, 0.06, 0.08);
const vec3 A_HOR = LIN(0.97, 0.88, 0.70);
const vec3 A_MIL = LIN(0.80, 0.71, 0.58);
const vec3 A_HAU = LIN(0.36, 0.34, 0.33);

float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
float bruit1(float x) {
  float i = floor(x), f = fract(x);
  return mix(h11(i), h11(i + 1.0), f * f * (3.0 - 2.0 * f));
}
float bruit2(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = h21(i), b = h21(i + vec2(1.0, 0.0));
  float c = h21(i + vec2(0.0, 1.0)), d = h21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm2(vec2 x) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { s += a * bruit2(x); x = x * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return s / 0.875;
}
// ciel : horizon, milieu, zénith selon l'heure (0 = crépuscule, 0,5 = minuit, 1 = aube)
void teintes(float hr, out vec3 cHor, out vec3 cMil, out vec3 cHau) {
  float s1 = smoothstep(0.0, 0.5, hr), s2 = smoothstep(0.5, 1.0, hr);
  cHor = mix(mix(C_HOR, N_HOR, s1), A_HOR, s2);
  cMil = mix(mix(C_MIL, N_MIL, s1), A_MIL, s2);
  cHau = mix(mix(C_HAU, N_HAU, s1), A_HAU, s2);
}
vec3 encoder(vec3 c) { return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }
`;

/* ---------- triangle plein écran ---------- */
export const SOMMET_PLEIN = `#version 300 es
void main() {
  vec2 s = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(s * 2.0 - 1.0, 0.0, 1.0);
}
`;

/* ---------- ciel, étoiles, lune, mer (avant le relief) ---------- */
export const CIEL = `${ENTETE}${COMMUN}
uniform vec2 u_res;
uniform float u_t;
uniform float u_heure;
uniform float u_horizon;     // hauteur de l'horizon à l'écran (unité : hauteur d'écran, centre = 0)
uniform float u_lacet;       // cap de la caméra : fait glisser nuages et étoiles dans les virages
uniform float u_tanv;
uniform vec3 u_oeil, u_av, u_dr, u_hc;
out vec4 sortie;

void main() {
  vec2 res = max(u_res, vec2(1.0));
  vec2 frag = gl_FragCoord.xy;
  vec2 p = (frag - 0.5 * res) / res.y;
  vec2 ps = p + vec2(u_lacet * 0.3, 0.0);
  float demi = 0.5 * res.x / res.y;
  float px = 1.0 / res.y;
  float t = u_t;
  float hr = clamp(u_heure, 0.0, 1.0);
  float H = u_horizon;

  float crep = 1.0 - smoothstep(0.0, 0.32, hr);
  float aube = smoothstep(0.66, 1.0, hr);
  float nuit = 1.0 - smoothstep(0.1, 0.44, abs(hr - 0.5));
  float s1 = smoothstep(0.0, 0.5, hr), s2 = smoothstep(0.5, 1.0, hr);
  vec3 cHor, cMil, cHau;
  teintes(hr, cHor, cMil, cHau);
  vec3 brume = mix(cHor, cMil, 0.35);

  // lune : monte puis redescend avec l'heure
  float hl = clamp((hr - 0.06) / 0.86, 0.0, 1.0);
  vec2 lune = vec2(mix(0.62, -0.02, hr) * demi, H - 0.05 + 0.40 * sin(PI * hl));
  float dl = length(p - lune);
  float visLune = smoothstep(H - 0.02, H + 0.05, lune.y) * (1.0 - 0.65 * aube);

  vec3 col;
  if (p.y >= H - px) {
    float y = max(p.y - H, 0.0);
    float ys = y * mix(1.0, 0.55, aube);
    col = mix(cHor, cMil, smoothstep(0.0, 0.11, ys));
    col = mix(col, cHau, smoothstep(0.06, 0.46, ys));
    vec2 dS = (p - vec2(-0.1 * demi, H)) * vec2(0.5, 2.4);
    col += AMBRE * exp(-length(dS) * 3.5) * crep * 0.45;           // soleil couché, côté Estérel
    vec2 dA = (p - vec2(0.5 * demi, H)) * vec2(0.5, 2.0);
    col += CHAMP_CL * exp(-length(dA) * 3.0) * aube * 0.35;        // jour qui se lève sur la mer
    col += AMBRE * exp(-y * 16.0) * nuit * 0.03;                   // halo des villes

    float n = fbm2(vec2(ps.x * 1.3 + t * 0.006, p.y * 9.0));
    float nuage = smoothstep(0.62, 0.84, n) * smoothstep(0.04, 0.1, y) * smoothstep(0.36, 0.14, y);
    vec3 cCrep = mix(ROSE * 0.95 + AMBRE * 0.2, C_HAU * 1.8, smoothstep(0.08, 0.3, y));
    vec3 cNuage = mix(mix(cCrep, LIN(0.08, 0.07, 0.065), s1), CHAMP_CL * 0.85, s2);
    col = mix(col, cNuage, nuage * 0.6);

    vec2 ge = ps * 70.0;
    vec2 ce = floor(ge);
    float he = h21(ce);
    vec2 de = (fract(ge) - 0.5 - (h22(ce) - 0.5) * 0.6) / 70.0;
    float etoile = step(0.968, he) * exp(-dot(de, de) / (px * px * 1.3));
    etoile *= 0.55 + 0.45 * sin(t * (1.0 + he * 3.0) + he * 40.0);
    col += CHAMP_CL * etoile * nuit * smoothstep(0.04, 0.2, y) * (1.0 - nuage) * 0.8;

    float disque = smoothstep(0.021 + px, 0.021 - px, dl);
    vec3 cLune = LIN(0.98, 0.91, 0.76) * (0.8 + 0.2 * bruit2((p - lune) * 80.0 + 3.0)) * 1.4;
    col = mix(col, cLune, disque * visLune * (1.0 - nuage * 0.7));
    col += OR * (exp(-dl * 9.0) * 0.06 + exp(-dl * 45.0) * 0.12) * visLune * (1.0 - nuage * 0.4);
  } else {
    // ---------- mer : plan à l'altitude 0, vu depuis l'œil (la route domine l'eau)
    float d = max(H - p.y, 0.0015);
    vec2 q = p * 2.0 * u_tanv;
    vec3 dir = normalize(u_av + q.x * u_dr + q.y * u_hc);
    float tt = min(u_oeil.y / max(-dir.y, 0.0008), 80000.0);
    vec2 rel = dir.xz * tt;
    vec2 avh = u_av.xz / max(length(u_av.xz), 1e-3);
    float lat = dot(rel, u_dr.xz), loin = dot(rel, avh);

    float zc = min(1.0 / d, 120.0);
    float scint = smoothstep(0.42, 0.82, bruit2(vec2(p.x * 22.0, zc * 4.0 - t * 1.1)));
    float haut = smoothstep(4.0, 18.0, u_oeil.y);
    scint = mix(scint, smoothstep(0.5, 0.86, bruit2(vec2(lat * 0.75, loin * 0.3 - t * 0.9))), haut);
    float houle = bruit2(vec2(lat * 0.012, loin * 0.06 + t * 0.3));
    houle = mix(0.5, houle, smoothstep(0.015, 0.08, d));
    col = mix(cHor * 0.55, mix(cMil, ENCRE, 0.7) * 0.25, smoothstep(0.0, 0.16, d));
    col *= 0.75 + 0.5 * houle;
    col *= 1.0 + haut * 0.5 * (bruit2(vec2(lat * 0.09, loin * 0.05) + t * 0.05) - 0.5);
    float lc = 0.006 + d * 0.17;
    float dxl = (p.x - lune.x) / lc;
    col += CHAMP * exp(-dxl * dxl) * (0.15 + 1.6 * scint) * exp(-d * 2.2) * visLune * 0.5
           * smoothstep(H, H + 0.08, lune.y);
    vec2 dSm = (p - vec2(-0.1 * demi, H)) * vec2(0.5, 4.0);
    col += AMBRE * exp(-length(dSm) * 3.0) * crep * (0.1 + 0.5 * scint) * 0.5;
    col += CHAMP_CL * exp(-length((p - vec2(0.5 * demi, H)) * vec2(0.5, 4.0)) * 3.0) * aube * (0.1 + 0.4 * scint) * 0.5;
    col = mix(col, brume * 0.6, exp(-d * 45.0) * 0.75);
  }
  sortie = vec4(encoder(col), 0.0);
}
`;

/* ---------- terrain : grille polaire centrée sur la caméra, altitudes lues dans le MNT ---------- */
export const TERRAIN_VS = `${ENTETE}
in vec2 a_g;                       // x : azimut -1..1, y : distance 0..1
uniform mat4 u_vp;
uniform vec3 u_oeil;
uniform float u_cap;
uniform float u_ouv;               // demi-ouverture d'azimut (rad)
uniform float u_rmin;
uniform float u_rmax;
uniform sampler2D u_mnt;
uniform vec4 u_grille;             // largeur, hauteur, cellule, hmax
uniform sampler2D u_mntA, u_mntB;  // relief fin à 5 m des deux villes les plus proches
uniform vec4 u_rectA, u_rectB;     // x0, z0, côté, présence 0..1
out vec3 v_monde;
out vec3 v_n;
out float v_r;
out float v_h;
out float v_ecume;

float texel(ivec2 c) {
  ivec2 s = ivec2(u_grille.xy);
  c = clamp(c, ivec2(0), s - 1);
  return texelFetch(u_mnt, ivec2(c.x, s.y - 1 - c.y), 0).r;
}
float grossier(vec2 xz) {
  vec2 g = xz / u_grille.z - 0.5;
  vec2 i = floor(g);
  vec2 f = g - i;
  f = f * f * (3.0 - 2.0 * f);     // lissage : pas de plis aux limites des cellules de 30 m
  ivec2 a = ivec2(i);
  float h = mix(mix(texel(a), texel(a + ivec2(1, 0)), f.x), mix(texel(a + ivec2(0, 1)), texel(a + ivec2(1, 1)), f.x), f.y);
  vec2 bord = min(xz, u_grille.xy * u_grille.z - xz);
  return h * smoothstep(0.0, 1500.0, min(bord.x, bord.y));   // hors grille : la mer
}
float bordure(vec2 uv) {
  vec2 e = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
  return e.x * e.y;
}
float altitude(vec2 xz) {
  vec2 ua = (xz - u_rectA.xy) / max(u_rectA.z, 1.0);
  vec2 ub = (xz - u_rectB.xy) / max(u_rectB.z, 1.0);
  float pa = u_rectA.w * bordure(ua), pb = u_rectB.w * bordure(ub);
  if (pa > 0.999) return textureLod(u_mntA, vec2(ua.x, 1.0 - ua.y), 0.0).r;
  if (pb > 0.999) return textureLod(u_mntB, vec2(ub.x, 1.0 - ub.y), 0.0).r;
  float h = grossier(xz);
  if (pb > 0.0) h = mix(h, textureLod(u_mntB, vec2(ub.x, 1.0 - ub.y), 0.0).r, pb);
  if (pa > 0.0) h = mix(h, textureLod(u_mntA, vec2(ua.x, 1.0 - ua.y), 0.0).r, pa);
  return h;
}

void main() {
  float r = u_rmin * pow(u_rmax / u_rmin, a_g.y);
  float az = u_cap + a_g.x * u_ouv;
  vec2 xz = u_oeil.xz + r * vec2(sin(az), cos(az));
  float h = altitude(xz);
  float e = max(8.0, r * 0.02);
  float hx = altitude(xz + vec2(e, 0.0)) - h;
  float hz = altitude(xz + vec2(0.0, e)) - h;
  v_n = normalize(vec3(-hx, e, -hz));
  v_monde = vec3(xz.x, h, xz.y);
  v_r = r;
  v_h = h;
  // l'écume n'existe que le long de la mer ouverte (canal G du relief fin), jamais sur les étangs
  vec2 ua = (xz - u_rectA.xy) / max(u_rectA.z, 1.0);
  vec2 ub = (xz - u_rectB.xy) / max(u_rectB.z, 1.0);
  v_ecume = max(u_rectA.w * bordure(ua) * textureLod(u_mntA, vec2(ua.x, 1.0 - ua.y), 0.0).g,
                u_rectB.w * bordure(ub) * textureLod(u_mntB, vec2(ub.x, 1.0 - ub.y), 0.0).g);
  gl_Position = u_vp * vec4(v_monde, 1.0);
}
`;

export const TERRAIN_FS = `${ENTETE}${COMMUN}
in vec3 v_monde;
in vec3 v_n;
in float v_r;
in float v_h;
in float v_ecume;
uniform vec3 u_oeil, u_lumDir, u_lumCol, u_av;
uniform float u_heure, u_fondu, u_xRouge, u_t;
uniform sampler2D u_lum, u_ortA, u_ortB;
uniform vec4 u_rectA, u_rectB;
uniform vec4 u_grille;
out vec4 sortie;

float bordure(vec2 uv) {
  vec2 e = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
  return e.x * e.y;
}

void main() {
  if (v_h < 0.04) discard;                                  // l'eau : c'est la mer du premier passage
  if (u_fondu < 0.999 && h21(gl_FragCoord.xy) > u_fondu) discard;
  float hr = clamp(u_heure, 0.0, 1.0);
  float crep = 1.0 - smoothstep(0.0, 0.32, hr);
  float aube = smoothstep(0.66, 1.0, hr);
  float nuit = 1.0 - smoothstep(0.1, 0.44, abs(hr - 0.5));
  vec3 cHor, cMil, cHau;
  teintes(hr, cHor, cMil, cHau);
  vec3 brume = mix(cHor, cMil, 0.35);

  vec2 w = v_monde.xz;
  float proche = 1.0 - smoothstep(40.0, 700.0, v_r);
  vec2 ua = (w - u_rectA.xy) / max(u_rectA.z, 1.0);
  vec2 ub = (w - u_rectB.xy) / max(u_rectB.z, 1.0);
  float pa = u_rectA.w * bordure(ua), pb = u_rectB.w * bordure(ub);
  float photo = max(pa, pb);
  vec3 n = normalize(v_n);
  vec2 g = vec2(bruit2(w * 0.55), bruit2(w * 0.55 + 7.3)) - 0.5;
  g += (vec2(bruit2(w * 2.3 + 1.1), bruit2(w * 2.3 + 4.7)) - 0.5) * 0.5;
  n = normalize(n + vec3(g.x, 0.0, g.y) * 0.9 * proche * (1.0 - photo));
  float pente = 1.0 - n.y;

  vec2 uv = vec2(w.x / (u_grille.x * u_grille.z), 1.0 - w.y / (u_grille.y * u_grille.z));
  float L = texture(u_lum, uv).r;

  // sol : schiste et pinède à l'ouest (Maures), porphyre rouge de l'Estérel à l'est
  float rouge = smoothstep(u_xRouge, u_xRouge + 3500.0, w.x);
  float strate = bruit2(vec2(w.x * 0.07 + w.y * 0.05, v_h * 0.35));
  vec3 schiste = LIN(0.11, 0.095, 0.09);
  vec3 porphyre = LIN(0.40, 0.14, 0.085) * (0.7 + 0.6 * strate);
  vec3 sol = mix(schiste, porphyre, rouge);
  float veg = (1.0 - smoothstep(0.28, 0.6, pente)) * (1.0 - smoothstep(260.0, 520.0, v_h)) * (0.55 + 0.45 * bruit2(w * 0.02));
  vec3 pin = LIN(0.028, 0.05, 0.03) * (0.6 + 0.9 * bruit2(w * 0.45));
  sol = mix(sol, pin, veg * mix(0.9, 0.55, rouge));
  float plage = (1.0 - smoothstep(0.5, 2.4, v_h)) * (1.0 - smoothstep(0.2, 0.6, L));
  sol = mix(sol, LIN(0.40, 0.33, 0.23), plage);
  sol = mix(sol, LIN(0.11, 0.10, 0.095), smoothstep(0.05, 0.4, L) * 0.85);   // ville : sol bâti

  // photo aérienne : les vraies plages, jardins, quais et parkings, autour de chaque ville
  if (pb > 0.0) sol = mix(sol, pow(texture(u_ortB, vec2(ub.x, 1.0 - ub.y)).rgb, vec3(2.2)) * 0.9, pb);
  if (pa > 0.0) sol = mix(sol, pow(texture(u_ortA, vec2(ua.x, 1.0 - ua.y)).rgb, vec3(2.2)) * 0.9, pa);
  // la photo fait 1,5 m par pixel : de près, un grain fin lui rend de la matière
  sol *= 1.0 + (g.x + g.y) * 0.55 * proche * photo;

  // éclairage : ambiance de ciel + lumière du couchant, de la lune ou du jour
  vec3 ciel = mix(cMil, cHau, 0.4) * 0.9 + cHor * 0.25;
  vec3 ambiant = mix(ENCRE * 0.6, ciel, 0.5 + 0.5 * n.y) * (0.5 + 0.3 * (crep + aube));
  ambiant += LIN(0.36, 0.34, 0.32) * nuit * 0.26 * photo;                      // nuit claire : on devine le sol réel
  float diff = max(dot(n, normalize(u_lumDir)), 0.0);
  float rasant = pow(clamp(1.0 - abs(dot(n, normalize(u_oeil - v_monde))), 0.0, 1.0), 3.0);
  vec3 col = sol * (ambiant + u_lumCol * diff) + cHor * rasant * 0.05 * (crep + aube + nuit * 0.3) * (1.0 - photo);

  // villes allumées : halo continu de loin ; dans les zones détaillées, ce sont les fenêtres qui éclairent
  float allume = mix(0.5, 1.0, smoothstep(0.0, 0.2, hr)) * (1.0 - 0.7 * aube);
  vec2 cel = floor(w / 9.0);
  vec2 dc = fract(w / 9.0) - 0.5;
  float rnd = h21(cel);
  float pts = step(1.0 - L * 0.6, rnd) * exp(-dot(dc, dc) * 60.0) * (0.6 + 0.4 * sin(u_t * (0.7 + rnd * 2.0) + rnd * 30.0));
  pts *= smoothstep(700.0, 1500.0, v_r) * (1.0 - photo);
  float moy = L * L * 0.55 * smoothstep(350.0, 2600.0, v_r);
  col += mix(SODIUM, CHAMP_CL, h21(cel + 3.1)) * (moy * mix(1.0, 0.1, photo) + pts * 2.4) * allume * 1.6;
  col += sol * SODIUM * L * L * allume * 0.75 * photo;                          // rues éclairées : le sol photo se réchauffe

  // écume : un liseré vivant sur le rivage
  float fr = (1.0 - smoothstep(0.04, 0.16 + 0.22 * bruit2(w * 0.05), v_h)) * clamp(v_ecume, 0.0, 1.0);
  float ecume = fr * smoothstep(0.35, 0.8, bruit2(w * vec2(0.22, 0.31) + u_t * vec2(0.18, -0.12)));
  col += mix(cHor, vec3(0.6, 0.62, 0.62), 0.6) * ecume * (0.12 + 0.3 * (crep + aube)) * (1.0 - smoothstep(300.0, 2500.0, v_r));

  // brume : plus épaisse dans les creux et sur la mer
  float k = (1.0 / 11000.0) * (1.0 + 2.2 * exp(-v_h / 70.0));
  float brouillard = 1.0 - exp(-v_r * k);
  col = mix(col, brume * 0.55 + cHor * 0.1 * (crep + aube), brouillard * 0.88);
  sortie = vec4(encoder(col), 1.0);
}
`;

/* ---------- ruban de la route ---------- */
export const ROUTE_VS = `${ENTETE}
in vec3 a_pos;
in vec4 a_c;                       // latéral -1..1, abscisse curviligne, éclairage, mur
uniform mat4 u_vp;
out vec3 v_monde;
out vec4 v_c;
void main() {
  v_monde = a_pos;
  v_c = a_c;
  gl_Position = u_vp * vec4(a_pos, 1.0);
}
`;

export const ROUTE_FS = `${ENTETE}${COMMUN}
in vec3 v_monde;
in vec4 v_c;
uniform vec3 u_oeil, u_av, u_dr;
uniform float u_heure, u_largeur;
out vec4 sortie;

void main() {
  float hr = clamp(u_heure, 0.0, 1.0);
  float crep = 1.0 - smoothstep(0.0, 0.32, hr);
  float aube = smoothstep(0.66, 1.0, hr);
  vec3 cHor, cMil, cHau;
  teintes(hr, cHor, cMil, cHau);
  vec3 brume = mix(cHor, cMil, 0.35);
  float lat = v_c.x, s = v_c.y, lampe = v_c.z;
  vec3 rel = v_monde - u_oeil;
  float r = length(rel);
  vec2 avh = u_av.xz / max(length(u_av.xz), 1e-3);
  float ahead = dot(rel.xz, avh), cote = dot(rel.xz, u_dr.xz);

  vec3 col;
  if (v_c.w > 0.5) {
    col = LIN(0.07, 0.062, 0.055) * (0.5 + 0.8 * lampe) + cHor * 0.02;
  } else {
    float flaque = smoothstep(0.4, 0.72, bruit2(vec2(s * 0.09, lat * 1.4 + 3.0)));
    float ph = fract(s / 30.0);
    float dl = (ph - 0.5) * 30.0;
    float pool = lampe * exp(-dl * dl / 70.0) * exp(-pow(lat - 0.75, 2.0) * 1.6);
    float phare = step(0.0, ahead) * exp(-max(ahead - 3.0, 0.0) * 0.045) * exp(-cote * cote * 0.025);
    vec3 eclair = SODIUM * pool * 0.9 + LIN(1.0, 0.94, 0.82) * phare * 0.5 + cHor * 0.04 + 0.006;
    float vis = clamp(abs(v_monde.y - u_oeil.y) / max(r, 1.0), 0.0, 1.0);
    float fres = 0.04 + 0.7 * pow(1.0 - vis, 4.0);
    vec3 reflet = mix(cHor, cMil, 0.5);
    col = LIN(0.07, 0.066, 0.068) * eclair * 1.4;
    col += reflet * fres * (0.18 + 0.5 * flaque);
    col += SODIUM * pool * fres * (0.2 + 0.6 * flaque);
    // marquages : axe en tirets, rives continues
    float lm = lat * u_largeur;
    float fw = max(fwidth(lm), 1e-3);
    float axe = smoothstep(0.1 + fw, 0.1 - fw, abs(lm)) * step(fract(s / 13.0), 0.23);
    float rive = smoothstep(0.1 + fw, 0.1 - fw, abs(abs(lm) - (u_largeur - 0.55)));
    float marq = min(1.0, (axe + rive * 0.8) * 1.0);
    col += LIN(0.8, 0.77, 0.7) * marq * (eclair * 0.7 + 0.025) * mix(1.0, 0.4, smoothstep(40.0, 400.0, r));
  }
  float k = 1.0 / 11000.0;
  col = mix(col, brume * 0.55 + cHor * 0.1 * (crep + aube), (1.0 - exp(-r * k)) * 0.88);
  sortie = vec4(encoder(col), 1.0);
}
`;

/* ---------- solides : digues, repères, mâts ---------- */
export const SOLIDE_VS = `${ENTETE}
in vec3 a_pos;
in vec3 a_n;
in vec4 a_c;                       // type, graine, hauteur relative 0..1, réservé
uniform mat4 u_vp;
out vec3 v_monde;
out vec3 v_n;
out vec4 v_c;
void main() {
  v_monde = a_pos;
  v_n = a_n;
  v_c = a_c;
  gl_Position = u_vp * vec4(a_pos, 1.0);
}
`;

export const SOLIDE_FS = `${ENTETE}${COMMUN}
in vec3 v_monde;
in vec3 v_n;
in vec4 v_c;
uniform vec3 u_oeil, u_lumDir, u_lumCol;
uniform float u_heure, u_t;
out vec4 sortie;

void main() {
  float hr = clamp(u_heure, 0.0, 1.0);
  float crep = 1.0 - smoothstep(0.0, 0.32, hr);
  float aube = smoothstep(0.66, 1.0, hr);
  float nuit = 1.0 - smoothstep(0.1, 0.44, abs(hr - 0.5));
  vec3 cHor, cMil, cHau;
  teintes(hr, cHor, cMil, cHau);
  vec3 brume = mix(cHor, cMil, 0.35);
  vec3 n = normalize(v_n);
  float type = v_c.x;
  float r = distance(v_monde, u_oeil);
  vec3 base;
  if (type < 0.5) base = LIN(0.20, 0.19, 0.18);                      // digue : pierre
  else if (type < 1.5) base = LIN(0.55, 0.47, 0.36);                 // bâtiment de pierre claire
  else if (type < 2.5) base = LIN(0.30, 0.12, 0.08);                 // toit, tuile
  else if (type < 3.5) base = LIN(0.05, 0.05, 0.055);                // mât
  else if (type < 4.5) base = LIN(0.50, 0.44, 0.34);                 // monument éclairé
  else if (type < 5.5) base = LIN(0.38, 0.40, 0.42);                 // métal de la grande roue
  else if (type < 6.5) base = LIN(0.42, 0.24, 0.12);                 // coupole : cuivre patiné, éclairé
  else base = LIN(0.60, 0.20, 0.13);                                 // nacelle
  float mono = step(3.5, type) * (1.0 - step(4.5, type)) + step(5.5, type) * (1.0 - step(6.5, type)) * 0.8 + step(4.5, type) * (1.0 - step(5.5, type)) * 0.5;
  vec3 ciel = mix(cMil, cHau, 0.4) * 0.9 + cHor * 0.25;
  vec3 ambiant = mix(ENCRE * 0.6, ciel, 0.5 + 0.5 * n.y) * (0.5 + 0.3 * (crep + aube));
  float diff = max(dot(n, normalize(u_lumDir)), 0.0);
  vec3 col = base * (ambiant + u_lumCol * diff);
  // projecteurs au pied des monuments, éclairage par le bas
  float bas = 1.0 - clamp(v_c.z, 0.0, 1.0);
  col += base * SODIUM * mono * (0.35 + 1.4 * bas * bas) * (0.5 + 0.5 * max(n.y, 0.2 - n.y * 0.0));
  // fenêtres allumées des bâtiments
  if (type > 0.5 && type < 1.5) {
    vec2 f = vec2(v_monde.x + v_monde.z, v_monde.y) * vec2(0.55, 0.42);
    vec2 c = floor(f);
    float on = step(0.72, h21(c + v_c.y * 13.0)) * step(abs(n.y), 0.5);
    vec2 d = fract(f) - 0.5;
    col += SODIUM * on * smoothstep(0.34, 0.2, max(abs(d.x), abs(d.y))) * 0.7 * (1.0 - 0.6 * aube);
  }
  float k = 1.0 / 11000.0;
  col = mix(col, brume * 0.55 + cHor * 0.1 * (crep + aube), (1.0 - exp(-r * k)) * 0.88);
  sortie = vec4(encoder(col), 1.0);
}
`;

/* ---------- bâtiments réels : extrusions BD TOPO, fenêtres procédurales, toits teintés par la photo ---------- */
export const BATI_VS = `${ENTETE}
in vec3 a_pos;
in vec4 a_n;                       // normale, 1 = toit
in vec4 a_c;                       // u le long du mur, v au-dessus du sol, graine, méta (drapeaux + 16 × hauteur)
uniform mat4 u_vp;
out vec3 v_monde;
out vec3 v_n;
out float v_toit;
out vec2 v_uv;
out float v_graine;
flat out int v_drap;
out float v_hb;
void main() {
  v_monde = a_pos;
  v_n = a_n.xyz;
  v_toit = a_n.w;
  v_uv = a_c.xy;
  v_graine = a_c.z;
  v_drap = int(a_c.w) & 15;
  v_hb = floor(a_c.w / 16.0);
  gl_Position = u_vp * vec4(a_pos, 1.0);
}
`;

export const BATI_FS = `${ENTETE}${COMMUN}
in vec3 v_monde;
in vec3 v_n;
in float v_toit;
in vec2 v_uv;
in float v_graine;
flat in int v_drap;
in float v_hb;
uniform vec3 u_oeil, u_lumDir, u_lumCol;
uniform float u_heure, u_t, u_fondu;
uniform sampler2D u_ortho;
uniform vec4 u_rect;               // x0, z0, côté, -
out vec4 sortie;

void main() {
  if (u_fondu < 0.999 && h21(gl_FragCoord.xy) > u_fondu) discard;
  float hr = clamp(u_heure, 0.0, 1.0);
  float crep = 1.0 - smoothstep(0.0, 0.32, hr);
  float aube = smoothstep(0.66, 1.0, hr);
  vec3 cHor, cMil, cHau;
  teintes(hr, cHor, cMil, cHau);
  vec3 brume = mix(cHor, cMil, 0.35);
  vec3 n = normalize(v_n);
  float r = distance(v_monde, u_oeil);
  float bord = float((v_drap & 1) != 0);
  float commerce = float((v_drap & 2) != 0);

  vec3 ciel = mix(cMil, cHau, 0.4) * 0.9 + cHor * 0.25;
  vec3 ambiant = mix(ENCRE * 0.6, ciel, 0.5 + 0.5 * n.y) * (0.55 + 0.35 * (crep + aube)) + LIN(0.22, 0.23, 0.27) * 0.14;
  float diff = max(dot(n, normalize(u_lumDir)), 0.0);

  // part de fenêtres allumées : beaucoup à 18 h, quelques insomniaques à 5 h, aucune au jour
  float part = mix(0.46, 0.07, smoothstep(0.08, 0.92, hr)) * (1.0 - smoothstep(0.9, 1.0, hr));

  vec3 col;
  if (v_toit > 0.5) {
    vec2 uv = (v_monde.xz - u_rect.xy) / max(u_rect.z, 1.0);
    vec3 tuile = mix(LIN(0.56, 0.32, 0.24), LIN(0.50, 0.48, 0.46), step(0.72, v_graine));
    vec3 sol = tuile;
    if (uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0) sol = pow(texture(u_ortho, vec2(uv.x, 1.0 - uv.y)).rgb, vec3(2.2));
    col = sol * (ambiant + u_lumCol * diff);
    col += sol * SODIUM * 0.05 * (1.0 - aube);                     // lueur de la ville qui remonte
  } else {
    // enduit : crème, ocre, rose pâle, blanc d'immeuble
    float g = v_graine;
    vec3 enduit = g < 0.3 ? LIN(0.74, 0.66, 0.53) : g < 0.55 ? LIN(0.70, 0.58, 0.46) : g < 0.75 ? LIN(0.74, 0.62, 0.56) : LIN(0.80, 0.78, 0.72);
    float v = v_uv.y, u = v_uv.x;
    float immeuble = step(9.0, v_hb);
    // dalles de balcons sur les immeubles
    float etage = fract(v / 3.1);
    float dalle = immeuble * smoothstep(0.1, 0.05, etage);
    col = enduit * (ambiant + u_lumCol * diff) * (1.0 - dalle * 0.45);

    // éclairage public : le bas des façades capte la lumière de la rue
    float rue = exp(-max(v, 0.0) / mix(5.0, 8.5, bord)) * (0.5 + 0.5 * bord);
    col += enduit * SODIUM * rue * 0.42 * (1.0 - 0.85 * aube) * smoothstep(-1.0, 0.3, v);

    // fenêtres : grille régulière, allumage propre à chaque bâtiment
    float lx = 3.4, ly = 3.1;
    vec2 f = vec2(u / lx, v / ly);
    vec2 c = floor(f), d = fract(f);
    float largeur = max(fwidth(f.x), fwidth(f.y));
    float dans = step(0.0, v) * step(v, max(v_hb - 0.9, 0.0));
    float masque = smoothstep(0.28, 0.28 + largeur * 1.5, d.x) * smoothstep(0.72, 0.72 - largeur * 1.5, d.x)
                 * smoothstep(0.30, 0.30 + largeur * 1.5, d.y) * smoothstep(0.80, 0.80 - largeur * 1.5, d.y);
    float tire = h21(c + v_graine * 91.7);
    float ouverte = step(1.0 - part, tire);
    vec3 teinte = mix(LIN(1.0, 0.72, 0.42), LIN(1.0, 0.86, 0.64), h21(c + 3.3 + v_graine * 11.0));
    vec3 ampoule = teinte * (0.6 + 0.8 * h21(c * 1.7 + v_graine));
    vec3 vitre = mix(cHor, cMil, 0.5) * 0.14 + ENCRE * 0.3;
    vec3 fenetre = mix(vitre, ampoule, ouverte) * (1.0 - 0.8 * aube * (1.0 - ouverte));
    // de loin, la grille se fond en sa moyenne : rien ne scintille
    float loin = smoothstep(0.3, 0.8, largeur);
    vec3 moyenne = mix(vitre, teinte, part) * 0.2;
    col = mix(col, fenetre, masque * dans * (1.0 - loin) * step(abs(n.y), 0.5));
    col += moyenne * dans * loin;

    // rez-de-chaussée du front de mer : vitrines et terrasses
    float rdc = (bord * 0.6 + commerce) * step(0.0, v) * step(v, 3.3);
    if (rdc > 0.0) {
      float b6 = floor(u / 7.0);
      float ouvert = step(0.5, h21(vec2(b6, v_graine * 37.0))) * (1.0 - 0.6 * smoothstep(0.3, 0.85, hr));
      float baie = smoothstep(0.08, 0.14, fract(u / 7.0)) * smoothstep(0.92, 0.86, fract(u / 7.0));
      float vit = smoothstep(0.5, 0.8, v) * smoothstep(2.9, 2.6, v) * baie;
      col += LIN(1.0, 0.76, 0.46) * ouvert * vit * min(rdc, 1.0) * 0.55 * (1.0 - aube);
    }
  }
  float k = 1.0 / 11000.0;
  col = mix(col, brume * 0.55 + cHor * 0.1 * (crep + aube), (1.0 - exp(-r * k)) * 0.88);
  sortie = vec4(encoder(col), 1.0);
}
`;

/* ---------- palmiers, pins, bateaux : un maillage, des milliers d'exemplaires ---------- */
export const INST_VS = `${ENTETE}
in vec3 a_pos;
in vec3 a_n;
in float a_part;
in vec4 a_i0;                      // x, y, z, échelle
in vec2 a_i1;                      // lacet, graine
uniform mat4 u_vp;
uniform float u_t;
out vec3 v_monde;
out vec3 v_n;
flat out int v_part;
out float v_graine;
out float v_y;
void main() {
  float c = cos(a_i1.x), s = sin(a_i1.x);
  vec3 p = a_pos;
  int part = int(a_part + 0.5);
  // palmes et houppiers bougent un peu au vent ; les mâts de certains bateaux n'existent pas
  if (part == 1 || part == 3) p.xz += vec2(sin(u_t * 0.9 + a_i1.y * 40.0), cos(u_t * 0.7 + a_i1.y * 30.0)) * 0.006 * max(p.y, 0.0);
  if (part == 6 && a_i1.y > 0.65) p = vec3(0.0);
  if (part == 5 && a_i1.y < 0.25) p *= 0.0;
  vec3 r = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  v_monde = a_i0.xyz + r * a_i0.w;
  v_n = vec3(a_n.x * c + a_n.z * s, a_n.y, -a_n.x * s + a_n.z * c);
  v_part = part;
  v_graine = a_i1.y;
  v_y = a_pos.y;
  gl_Position = u_vp * vec4(v_monde, 1.0);
}
`;

export const INST_FS = `${ENTETE}${COMMUN}
in vec3 v_monde;
in vec3 v_n;
flat in int v_part;
in float v_graine;
in float v_y;
uniform vec3 u_oeil, u_lumDir, u_lumCol;
uniform float u_heure, u_fondu;
out vec4 sortie;
void main() {
  if (u_fondu < 0.999 && h21(gl_FragCoord.xy) > u_fondu) discard;
  float hr = clamp(u_heure, 0.0, 1.0);
  float crep = 1.0 - smoothstep(0.0, 0.32, hr);
  float aube = smoothstep(0.66, 1.0, hr);
  vec3 cHor, cMil, cHau;
  teintes(hr, cHor, cMil, cHau);
  vec3 brume = mix(cHor, cMil, 0.35);
  vec3 n = normalize(v_n);
  vec3 base;
  float eclaire = 0.0;
  if (v_part == 0) { base = LIN(0.30, 0.22, 0.15); eclaire = 0.9; }           // stipe, éclairé depuis le trottoir
  else if (v_part == 1) { base = mix(LIN(0.14, 0.26, 0.11), LIN(0.20, 0.32, 0.13), v_graine); eclaire = 0.55; }
  else if (v_part == 2) { base = LIN(0.36, 0.26, 0.19); eclaire = 0.5; }                         // fût de pin
  else if (v_part == 3) { base = mix(LIN(0.11, 0.19, 0.10), LIN(0.15, 0.24, 0.11), v_graine); eclaire = 0.3; }
  else if (v_part == 4) { base = mix(LIN(0.82, 0.82, 0.80), LIN(0.30, 0.34, 0.42), step(0.8, v_graine)); eclaire = 0.25; }
  else if (v_part == 5) { base = LIN(0.72, 0.72, 0.70); eclaire = 0.25; }
  else base = LIN(0.30, 0.30, 0.32);
  vec3 ciel = mix(cMil, cHau, 0.4) * 0.9 + cHor * 0.25;
  vec3 ambiant = mix(ENCRE * 0.6, ciel, 0.5 + 0.5 * n.y) * (0.55 + 0.35 * (crep + aube)) + LIN(0.22, 0.23, 0.27) * 0.12;
  float diff = max(dot(n, normalize(u_lumDir)), 0.0);
  vec3 col = base * (ambiant + u_lumCol * diff);
  col += base * SODIUM * eclaire * (1.0 - 0.85 * aube) * 0.42;
  float r = distance(v_monde, u_oeil);
  col = mix(col, brume * 0.55 + cHor * 0.1 * (crep + aube), (1.0 - exp(-r / 11000.0)) * 0.88);
  sortie = vec4(encoder(col), 1.0);
}
`;

/* ---------- grande roue : ossature fixe, roue et nacelles en rotation, ampoules ---------- */
export const ROUE_VS = `${ENTETE}
in vec3 a_pos;                     // repère de la roue : x dans le plan, y haut (0 = moyeu), z = axe
in vec3 a_n;
in vec4 a_c;                       // type, partie (0 fixe, 1 tourne, 2 nacelle), centre de nacelle x, y
uniform mat4 u_vp;
uniform vec4 u_moyeu;              // x, y, z, lacet
uniform float u_angle, u_sol;
out vec3 v_monde;
out vec3 v_n;
out vec4 v_c;
vec2 tourner(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(p.x * c - p.y * s, p.x * s + p.y * c); }
void main() {
  vec3 p = a_pos, n = a_n;
  float part = a_c.y;
  if (part > 1.5) {
    vec2 g = tourner(a_c.zw, u_angle);
    p.xy = g + (p.xy - a_c.zw);
  } else if (part > 0.5) {
    p.xy = tourner(p.xy, u_angle);
    n.xy = tourner(n.xy, u_angle);
  }
  float c = cos(u_moyeu.w), s = sin(u_moyeu.w);
  vec3 r = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  v_monde = u_moyeu.xyz + r;
  v_n = vec3(n.x * c + n.z * s, n.y, -n.x * s + n.z * c);
  v_c = vec4(a_c.x, 0.0, clamp((v_monde.y - u_sol) / 33.0, 0.0, 1.0), 0.0);
  gl_Position = u_vp * vec4(v_monde, 1.0);
}
`;

export const ROUE_LUEUR_VS = `${ENTETE}
in vec2 a_coin;
in vec4 a_pos;                     // repère de la roue, taille
in vec4 a_col;                     // angle du point, rayon relatif, tourne, phase
uniform mat4 u_vp;
uniform vec3 u_dr, u_hc;
uniform vec4 u_moyeu;
uniform float u_angle, u_t;
out vec2 v_c;
out vec4 v_col;
void main() {
  vec3 p = a_pos.xyz;
  if (a_col.z > 0.5) { float c = cos(u_angle), s = sin(u_angle); p.xy = vec2(p.x * c - p.y * s, p.x * s + p.y * c); }
  float c = cos(u_moyeu.w), s = sin(u_moyeu.w);
  vec3 monde = u_moyeu.xyz + vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  monde += (u_dr * a_coin.x + u_hc * a_coin.y) * a_pos.w;
  // une onde dorée parcourt la roue, une lumière de phare passe sur les rayons
  float onde = 0.5 + 0.5 * sin(a_col.x * 3.0 - u_t * 1.1 + a_col.y * 5.0);
  float pointe = smoothstep(0.88, 1.0, sin(a_col.x - u_t * 0.45));
  vec3 or_ = vec3(1.0, 0.62, 0.22), blanc = vec3(1.0, 0.92, 0.76);
  v_col = vec4(mix(or_, blanc, onde * 0.55 + pointe * 0.45) * (0.5 + 0.7 * onde + pointe), 1.0);
  v_c = a_coin;
  gl_Position = u_vp * vec4(monde, 1.0);
}
`;

/* ---------- lueurs : têtes de lampadaires, feux de jetée (plaquettes additives) ---------- */
export const LUEUR_VS = `${ENTETE}
in vec2 a_coin;                    // -1..1
in vec4 a_pos;                     // xyz, taille (m)
in vec4 a_col;                     // rgb, phase
uniform mat4 u_vp;
uniform vec3 u_dr, u_hc;
uniform float u_t;
out vec2 v_c;
out vec4 v_col;
void main() {
  float cligne = 0.75 + 0.25 * sin(u_t * 2.0 + a_col.w * 40.0) * step(0.5, fract(a_col.w * 7.0));
  vec3 monde = a_pos.xyz + (u_dr * a_coin.x + u_hc * a_coin.y) * a_pos.w;
  v_c = a_coin;
  v_col = vec4(a_col.rgb * cligne, 1.0);
  gl_Position = u_vp * vec4(monde, 1.0);
}
`;

export const LUEUR_FS = `${ENTETE}
in vec2 v_c;
in vec4 v_col;
out vec4 sortie;
void main() {
  float d = dot(v_c, v_c);
  float i = exp(-d * 5.0) * 1.2 + exp(-d * 40.0) * 2.0;
  sortie = vec4(pow(v_col.rgb, vec3(1.0 / 2.2)) * i * step(d, 1.0), 0.0);
}
`;

/* ---------- composition : réflexions, bloom, bokehs, or liquide, vague, grain ---------- */
export const POST = `${ENTETE}${COMMUN}
uniform sampler2D u_scene;
uniform vec2 u_res;
uniform float u_t, u_heure, u_lumiere, u_vague, u_horizon, u_drone;
uniform vec2 u_p;
out vec4 sortie;

vec3 decoder(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
vec3 plafonner(vec3 c, float lim) {
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = 0.6 * lim;
  float e = max(lim - k, 1e-4);
  float Lp = L < k ? L : k + e * (1.0 - exp(-(L - k) / e));
  return c * (Lp / max(L, 1e-5));
}

void main() {
  vec2 res = max(u_res, vec2(1.0));
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / res;
  vec2 p = (frag - 0.5 * res) / res.y;
  float demi = 0.5 * res.x / res.y;
  float px = 1.0 / res.y;
  float t = u_t;
  float H = u_horizon;
  float hr = clamp(u_heure, 0.0, 1.0);
  float lum = clamp(u_lumiere, 0.0, 1.0);
  float calme = mix(0.3, 1.0, smoothstep(0.3, 1.0, lum));
  float crep = 1.0 - smoothstep(0.0, 0.32, hr);
  float aube = smoothstep(0.66, 1.0, hr);
  float nuit = 1.0 - smoothstep(0.1, 0.44, abs(hr - 0.5));

  vec4 sc = texture(u_scene, uv);
  vec3 col = decoder(sc.rgb);

  // reflets dans la mer : on remonte l'écran jusqu'au rivage, puis on se mire autour de cette ligne.
  // Ça reste juste à toute hauteur de caméra (à hauteur de moto, le rivage est presque sur l'horizon).
  if (p.y < H && sc.a < 0.5) {
    float d = H - p.y;
    float rivage = -10.0;
    float avant = p.y;
    for (int i = 1; i <= 10; i++) {
      float f = float(i) / 10.0;
      float y = p.y + d * f * f;
      if (textureLod(u_scene, vec2(uv.x, y + 0.5), 0.0).a > 0.5) { rivage = y; break; }
      avant = y;
    }
    if (rivage > -9.0) {
      // affine la ligne de rivage : sans ça, elle tombe en marches d'escalier
      for (int i = 0; i < 5; i++) {
        float m = 0.5 * (avant + rivage);
        if (textureLod(u_scene, vec2(uv.x, m + 0.5), 0.0).a > 0.5) rivage = m; else avant = m;
      }
      float e = rivage - p.y;
      // le miroir s'efface quand on s'éloigne du rivage, plus vite vu d'en haut
      float fres = (0.1 + 0.5 * exp(-d * 8.0)) * mix(1.0, exp(-e * 16.0) * 0.7, clamp(u_drone, 0.0, 1.0));
      vec3 refl = vec3(0.0);
      float couv = 0.0;
      for (int i = 0; i < 6; i++) {
        float k = float(i) / 5.0;
        float j = (bruit2(vec2(p.x * 70.0 + float(i) * 3.7, e * 260.0 + t * 0.5)) - 0.5) * (0.003 + e * 0.07);
        float ey = (0.002 + e * 0.5) * k * k;
        vec2 q = vec2(p.x + j, rivage + e + ey);
        vec2 uq = vec2(q.x / (res.x / res.y) + 0.5, q.y + 0.5);
        vec4 s = texture(u_scene, clamp(uq, vec2(0.002), vec2(0.998)));
        refl += decoder(s.rgb) * s.a;
        couv += s.a;
      }
      refl /= 6.0;
      couv /= 6.0;
      col = mix(col, col * 0.6 + refl * 1.7, clamp(couv * fres * 1.6, 0.0, 0.85));
      col += refl * fres * 0.6;
    }
  }

  // bloom léger : le halo des lumières vient de la plus petite mip du tampon
  vec3 halo = max(decoder(textureLod(u_scene, uv, 3.5).rgb) - 0.05, 0.0);
  col += halo * 0.9 * calme;
  vec3 halo2 = max(decoder(textureLod(u_scene, uv, 5.5).rgb) - 0.03, 0.0);
  col += halo2 * 0.6 * calme;

  // bokehs : lumières des villes qui passent avec la route
  vec2 vp = vec2(-0.12 * demi, H);
  vec3 bok = vec3(0.0);
  float actifs = mix(3.5, 7.0, nuit);
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    float a1 = h11(fi * 3.7 + 1.3), a2 = h11(fi * 9.1 + 2.7), a3 = h11(fi * 5.3 + 7.9);
    float ph = fract(a1 + t * 0.012 * (0.5 + a3));
    float ang = mix(mix(-0.12, 0.5, a2 * 2.0), PI - mix(-0.12, 0.5, a2 * 2.0 - 1.0), step(0.5, a2));
    float r = 0.05 + ph * ph * 1.05;
    vec2 pos = vp + vec2(cos(ang) * (demi * 0.95 + 0.1), sin(ang) * 0.7) * r;
    float rad = 0.006 + ph * ph * 0.085;
    float dd = length(p - pos);
    float disc = smoothstep(rad, rad - max(rad * 0.22, px * 1.5), dd);
    float bord = smoothstep(rad * 0.6, rad, dd) * disc;
    float vis = smoothstep(0.0, 0.18, ph) * smoothstep(1.0, 0.72, ph) * step(fi, actifs);
    vec3 tein = mix(mix(AMBRE, CHAMP_CL, a3), ROSE, crep * step(0.6, a3) * 0.6);
    bok += tein * (disc * 0.85 + bord * 0.22) * vis * (0.08 + 0.06 * a3) / (1.0 + rad * 16.0);
  }
  col += bok * (0.35 + 0.45 * nuit) * (1.0 - 0.85 * aube) * calme * 0.28 * (1.0 - clamp(u_drone, 0.0, 1.0));

  // or liquide : métaballs dorées, l'une suit le pointeur
  vec2 q = p + 0.05 * (vec2(bruit2(p * 3.0 + t * 0.2), bruit2(p * 3.0 + 17.0 - t * 0.17)) - 0.5);
  vec2 c0 = vec2(clamp(u_p.x, -1.0, 1.0) * demi, clamp(u_p.y, -1.0, 1.0) * 0.5);
  float tailleG = clamp(demi / 0.89, 0.45, 1.0);
  tailleG *= tailleG;
  vec2 e0 = q - c0;
  float k0 = 0.006 * tailleG, n0 = dot(e0, e0) + 1e-4;
  float F = k0 / n0;
  vec2 G = -2.0 * k0 * e0 / (n0 * n0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 ci = vec2(sin(t * (0.11 + 0.05 * fi) + fi * 2.1) * 0.55 * demi,
                   sin(t * (0.083 + 0.04 * fi) + fi * 1.3) * 0.25 - 0.05);
    vec2 e = q - ci;
    float ki = (0.004 + 0.0015 * fi) * tailleG, ni = dot(e, e) + 1e-4;
    F += ki / ni;
    G += -2.0 * ki * e / (ni * ni);
  }
  F = min(F, 40.0);
  float xg = clamp((F - 0.7) / 1.9, 0.0, 1.0);
  float hg = xg * xg * (3.0 - 2.0 * xg);
  vec2 pente = clamp(6.0 * xg * (1.0 - xg) / 1.9 * G, vec2(-200.0), vec2(200.0));
  vec3 nrm = normalize(vec3(-pente * 0.035, 1.0));
  float spec = pow(max(dot(nrm, normalize(vec3(-0.45, 0.55, 1.0))), 0.0), 40.0);
  float bordG = smoothstep(0.7, 1.0, F) * (1.0 - hg);
  float orVisible = calme * 0.4 * (1.0 - 0.85 * clamp(u_drone, 0.0, 1.0));    // vue de drone : le paysage d'abord
  col += OR * (hg * 0.014 + bordG * 0.03) * orVisible;
  col += CHAMP_CL * spec * smoothstep(0.75, 1.1, F) * 0.16 * orVisible;

  // vague d'or de transition (bas vers haut)
  float v = clamp(u_vague, 0.0, 1.0);
  float presence = smoothstep(0.0, 0.06, v) * smoothstep(1.0, 0.94, v);
  if (presence > 0.0) {
    float yf = mix(-0.62, 0.62, v) + 0.06 * (bruit1(p.x * 2.4 + t * 0.6) - 0.5) + 0.012 * sin(p.x * 9.0 - t * 3.0);
    float dy = p.y - yf;
    float derriere = smoothstep(0.012, -0.012, dy);
    float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, OR * L * 1.2 + ENCRE * 0.5, derriere * presence * 0.6);
    col *= 1.0 - 0.3 * exp(-abs(dy + 0.025) * 60.0) * presence;
    float ride = 0.7 + 0.3 * sin(p.x * 40.0 + t * 5.0 + dy * 60.0);
    col += CHAMP_CL * (exp(-abs(dy) * 80.0) * 0.9 * ride) * presence;
    col += OR * (exp(-abs(dy) * 14.0) * 0.1 + derriere * exp(dy * 6.0) * 0.06) * presence;
  }

  // grain, vignettage, intensité globale, plafond de luminance
  float g = h21(frag + mod(floor(t * 24.0), 97.0) * vec2(17.0, 31.0)) - 0.5;
  col *= 1.0 + g * 0.1;
  col += g * 0.0016;
  vec2 vv = uv * (1.0 - uv);
  col *= mix(0.5, 1.0, pow(clamp(vv.x * vv.y * 16.0, 0.0, 1.0), 0.3));
  col = max(col, 0.0) * lum;
  col = clamp(plafonner(col, mix(0.05, 1.0, smoothstep(0.4, 1.0, lum))), 0.0, 1.0);

  vec3 lo = col * 12.92;
  vec3 hi = 1.055 * pow(max(col, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055;
  vec3 srgb = mix(lo, hi, step(0.0031308, col));
  srgb += (h21(frag * 1.37 + 11.0) - 0.5) / 255.0;
  sortie = vec4(clamp(srgb, 0.0, 1.0), 1.0);
}
`;
