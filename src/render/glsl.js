// Shader code shared by everything that is drawn.

/** Atmosphere of the Earth. Heights and distances in kilometres. */
export const ATMOSPHERE = /* glsl */`
const float PI = 3.14159265;
const float RG = 6371.0;
const float RT = 6471.0;
const vec3 RAYLEIGH = vec3(5.802e-3, 13.558e-3, 33.1e-3);
const float MIE_SCATTER = 3.996e-3;
const float MIE_EXTINCT = 4.44e-3;
const vec3 OZONE = vec3(0.650e-3, 1.881e-3, 0.085e-3);
const vec3 SUN_COLOR = vec3(1.0, 0.949, 0.937);

uniform float uHaze;

void air(float h, out vec3 rayleigh, out float mie, out vec3 extinction) {
  h = max(h, 0.0);
  rayleigh = RAYLEIGH * exp(-h / 8.0);
  float m = exp(-h / 1.2) * uHaze;
  mie = MIE_SCATTER * m;
  extinction = rayleigh + MIE_EXTINCT * m + OZONE * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
}

// Length of a ray from height h (cosine mu to the zenith) to the top of the atmosphere, or to the ground.
float toTop(float h, float mu) {
  float r = RG + h;
  return max(0.0, -r * mu + sqrt(max(0.0, RT * RT - r * r * (1.0 - mu * mu))));
}
float toGround(float h, float mu) {
  float r = RG + h;
  float disc = RG * RG - r * r * (1.0 - mu * mu);
  return mu < 0.0 && disc >= 0.0 ? max(0.0, -r * mu - sqrt(disc)) : -1.0;
}
float heightAlong(float h, float mu, float t) {
  float r = RG + h;
  // sqrt(r^2 + t^2 + 2 r t mu) - RG written to keep precision near the ground
  float q = 2.0 * RG * h + h * h + t * t + 2.0 * r * t * mu;
  return q / (sqrt(RG * RG + q) + RG);
}

// Bruneton's mapping: plenty of resolution close to the horizon.
vec2 transmittanceUv(float h, float mu) {
  h = clamp(h, 0.0, RT - RG);
  float H = sqrt(RT * RT - RG * RG);
  float rho = sqrt(h * (h + 2.0 * RG));
  float d = toTop(h, mu);
  float low = RT - RG - h;
  float high = rho + H;
  return vec2((d - low) / (high - low) * (255.0 / 256.0) + 0.5 / 256.0, rho / H * (63.0 / 64.0) + 0.5 / 64.0);
}

float rayleighPhase(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(max(1e-4, 1.0 + g2 - 2.0 * g * c), 1.5)); }
float miePhase(float c) { return mix(hg(c, 0.8), hg(c, -0.2), 0.12); }
`;

/**
 * Sun and sky as seen from any point of the scene. Needs the tables made by Atmosphere.
 * textureLod everywhere: a plain texture() needs its neighbours, and then the card cannot skip a branch.
 */
export const LIGHT = /* glsl */`
uniform sampler2D tTransmittance;
uniform sampler2D tMulti;
uniform sampler2D tSky;
uniform sampler2D tAmbient;
uniform vec3 uSun;

/** Sunlight (colour) that reaches height h in km, with the disc sinking below the horizon. */
vec3 sunlight(float h) {
  h = max(h, 0.0);
  float dip = sqrt(h * (h + 2.0 * RG)) / (RG + h);
  float disc = smoothstep(-0.0052, 0.0052, uSun.y + dip);
  return textureLod(tTransmittance, transmittanceUv(h, uSun.y), 0.0).rgb * SUN_COLOR * disc;
}
vec3 multiScatter(float h) {
  return textureLod(tMulti, vec2(clamp(uSun.y * 0.5 + 0.5, 0.0, 1.0) * (31.0 / 32.0) + 0.5 / 32.0, clamp(h / 100.0, 0.0, 1.0) * (31.0 / 32.0) + 0.5 / 32.0), 0.0).rgb;
}
float sunAzimuth(vec3 d) {
  vec2 a = normalize(d.xz + 1e-6);
  vec2 b = normalize(uSun.xz + 1e-6);
  return acos(clamp(dot(a, b), -1.0, 1.0)) / PI;
}
vec2 skyUv(vec3 d, float eyeKm) {
  float dip = asin(clamp(sqrt(max(0.0, eyeKm * (eyeKm + 2.0 * RG))) / (RG + eyeKm), 0.0, 1.0));
  float l = asin(clamp(d.y, -1.0, 1.0)) + dip;
  float v = 0.5 + 0.5 * sign(l) * sqrt(min(1.0, abs(l) / (0.5 * PI)));
  return vec2(sqrt(sunAzimuth(d)) * (191.0 / 192.0) + 0.5 / 192.0, v * (127.0 / 128.0) + 0.5 / 128.0);
}
vec3 skyColor(vec3 d, float eyeKm) { return textureLod(tSky, skyUv(d, eyeKm), 0.0).rgb; }
/** Light from the whole sky (and the lit ground below) falling on a surface with normal n. */
vec3 ambient(vec3 n) {
  return textureLod(tAmbient, vec2(sunAzimuth(n) * (15.0 / 16.0) + 0.5 / 16.0, (asin(clamp(n.y, -1.0, 1.0)) / PI + 0.5) * (7.0 / 8.0) + 0.5 / 8.0), 0.0).rgb;
}
`;

/** Height maps around the flight, and shadows of the terrain made from them. Positions in metres of the frame. */
export const TERRAIN_MAPS = /* glsl */`
uniform sampler2D tShadowNear;
uniform sampler2D tShadowFar;
uniform sampler2D tHeightNear;
uniform sampler2D tHeightFar;
uniform vec4 uNearBox; // x0, z0, 1 / size, texels
uniform vec4 uFarBox;

// Bilinear by hand: not every GPU can filter 32-bit textures.
vec2 bilinear(sampler2D map, vec2 uv, float n) {
  vec2 p = uv * n - 0.5;
  vec2 f = fract(p);
  ivec2 i = ivec2(floor(p));
  ivec2 top = ivec2(int(n) - 1);
  vec2 a = texelFetch(map, clamp(i, ivec2(0), top), 0).rg;
  vec2 b = texelFetch(map, clamp(i + ivec2(1, 0), ivec2(0), top), 0).rg;
  vec2 c = texelFetch(map, clamp(i + ivec2(0, 1), ivec2(0), top), 0).rg;
  vec2 d = texelFetch(map, clamp(i + ivec2(1, 1), ivec2(0), top), 0).rg;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float insideBox(vec2 uv) {
  vec2 e = min(uv, 1.0 - uv);
  return smoothstep(0.0, 0.03, min(e.x, e.y));
}
float groundAt(vec2 xz) {
  vec2 near = (xz - uNearBox.xy) * uNearBox.z;
  if (insideBox(near) > 0.5) return bilinear(tHeightNear, near, uNearBox.w).r;
  return bilinear(tHeightFar, clamp((xz - uFarBox.xy) * uFarBox.z, 0.0, 1.0), uFarBox.w).r;
}
// Shadow maps store the height below which it is dark and the distance to what casts the shadow:
// the farther the ridge, the softer the edge, as the sun is half a degree wide.
float litBy(vec2 s, float y, float blur) {
  float w = s.g * 0.0047 + blur;
  return smoothstep(-w, w, y - s.r);
}
float terrainShadow(vec3 p) {
  vec2 near = (p.xz - uNearBox.xy) * uNearBox.z;
  vec2 far = (p.xz - uFarBox.xy) * uFarBox.z;
  float a = insideBox(near);
  float lit = a < 1.0 ? mix(1.0, litBy(bilinear(tShadowFar, clamp(far, 0.0, 1.0), uFarBox.w), p.y, 12.0), insideBox(far)) : 1.0;
  if (a > 0.0) lit = mix(lit, litBy(bilinear(tShadowNear, near, uNearBox.w), p.y, 1.5), a);
  return lit;
}
// Coarse version for the many samples of the mist.
float terrainShadowFast(vec3 p) {
  vec2 near = (p.xz - uNearBox.xy) * uNearBox.z;
  vec2 e = min(near, 1.0 - near);
  if (min(e.x, e.y) > 0.02) return litBy(texelFetch(tShadowNear, ivec2(near * uNearBox.w), 0).rg, p.y, 4.0);
  vec2 far = (p.xz - uFarBox.xy) * uFarBox.z;
  e = min(far, 1.0 - far);
  if (min(e.x, e.y) < 0.0) return 1.0;
  return litBy(texelFetch(tShadowFar, ivec2(far * uFarBox.w), 0).rg, p.y, 12.0);
}
`;

export const NOISE = /* glsl */`
float hash1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float hash3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
}
float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm2(vec2 p, int octaves) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < octaves; i++) { s += a * noise2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
  return s;
}
`;

/** Vertex helper: positions are relative to the camera, and the Earth curves away (with average refraction). */
export const CURVE = /* glsl */`
const float CURVE_RADIUS = 7.4e6;
vec3 bend(vec3 rel) { rel.y -= dot(rel.xz, rel.xz) / (2.0 * CURVE_RADIUS); return rel; }
vec3 unbend(vec3 rel) { rel.y += dot(rel.xz, rel.xz) / (2.0 * CURVE_RADIUS); return rel; }
`;

/** Light on solid things: sun through the air and past the ridges, sky from all around. */
export const SHADE = /* glsl */`
uniform vec3 uEye;
uniform float uSnow;
uniform float uTime;
uniform sampler2D tObjects;
uniform mat4 uObjectsMatrix;
uniform float uObjectsOn;
uniform sampler2D tOpen;

float objectShadow(vec3 rel) {
  if (uObjectsOn < 0.5) return 1.0;
  vec4 q = uObjectsMatrix * vec4(rel, 1.0);
  vec3 s = q.xyz * 0.5 + 0.5;
  vec2 e = min(s.xy, 1.0 - s.xy);
  float edge = smoothstep(0.0, 0.06, min(e.x, e.y));
  if (edge <= 0.0 || s.z >= 1.0) return 1.0;
  // Sixteen texels weighed as a smooth hill of three by three: soft edges without the sand that random samples leave.
  vec2 p = s.xy * float(textureSize(tObjects, 0).x) - 0.5;
  ivec2 at = ivec2(floor(p));
  vec2 f = fract(p);
  vec4 wx = vec4(1.0 - f.x, 1.0, 1.0, f.x) / 3.0;
  vec4 wy = vec4(1.0 - f.y, 1.0, 1.0, f.y) / 3.0;
  float lit = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) lit += step(s.z - 0.0006, texelFetch(tObjects, at + ivec2(x - 1, y - 1), 0).r) * wx[x] * wy[y];
  return mix(1.0, lit, edge);
}
float openness(vec2 xz) {
  vec2 uv = (xz - uNearBox.xy) * uNearBox.z;
  return mix(1.0, textureLod(tOpen, uv, 0.0).r, insideBox(uv));
}
/** Sunlight on a point, without the angle of the surface. */
vec3 sunOn(vec3 rel, vec3 world) {
  float lit = terrainShadow(world);
  if (lit > 0.0) lit *= objectShadow(rel);
  return sunlight(world.y * 1e-3) * lit;
}
`;
