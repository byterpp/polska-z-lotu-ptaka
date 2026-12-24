// Materials of the ground and of what stands on it.
import * as THREE from 'three';
import { ATMOSPHERE, LIGHT, TERRAIN_MAPS, NOISE, CURVE, SHADE } from './glsl.js';

export const FRAGMENT_HEAD = `precision highp float;
precision highp sampler2D;
out vec4 outColor;
${ATMOSPHERE}${LIGHT}${TERRAIN_MAPS}${NOISE}${CURVE}${SHADE}
uniform float uAutumn;
const vec3 SNOW = vec3(0.84, 0.88, 0.94);
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

/** Where photographed models of a city stand (render/facades.js): 1 there, 0 elsewhere. */
export const MODELS = /* glsl */`
uniform sampler2D tModels;
uniform vec4 uModels;
float modelAt(vec2 xz) {
  vec2 uv = (xz - uModels.xy) * uModels.z;
  if (uModels.w < 0.5 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return 0.0;
  return texture(tModels, uv).r;
}`;

const GROUND_VERTEX = /* glsl */`
precision highp sampler2D;
invariant gl_Position; // water lies exactly on the ground
uniform sampler2D tHeight;
uniform sampler2D tParentHeight;
uniform vec4 uTile;     // corner relative to the camera (x, z), side, quads along a side
uniform vec3 uInParent; // where this tile lies in its parent (u, v, side), side 0 = no parent
uniform float uFade;
uniform vec3 uEye;
out vec2 vUv;
out vec3 vRel;
${CURVE}${MODELS}
void main() {
  float h = texelFetch(tHeight, ivec2(position.xy), 0).r;
  if (uFade < 1.0) {
    vec2 p = (uInParent.xy + position.xy / uTile.w * uInParent.z) * uTile.w;
    ivec2 i = ivec2(min(floor(p), vec2(uTile.w - 1.0)));
    vec2 f = p - vec2(i);
    float a = mix(texelFetch(tParentHeight, i, 0).r, texelFetch(tParentHeight, i + ivec2(1, 0), 0).r, f.x);
    float b = mix(texelFetch(tParentHeight, i + ivec2(0, 1), 0).r, texelFetch(tParentHeight, i + ivec2(1, 1), 0).r, f.x);
    h = mix(mix(a, b, f.y), h, uFade);
  }
  vUv = position.xy / uTile.w;
  vec3 rel = vec3(uTile.x + vUv.x * uTile.z, h - uEye.y - position.z * (uTile.z * 0.03 + 2.0), uTile.y + vUv.y * uTile.z);
  // The model brings its own streets; the ground waits just below them and closes any cracks.
  rel.y -= 2.5 * step(0.5, modelAt(rel.xz + uEye.xz));
  vRel = bend(rel);
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const GROUND_FRAGMENT = `${FRAGMENT_HEAD}
in vec2 vUv;
in vec3 vRel;
uniform sampler2D tSurface;
uniform sampler2D tAlbedo;
uniform sampler2D tParentSurface;
uniform sampler2D tParentAlbedo;
uniform vec3 uInParent;
uniform float uFade;
uniform float uTrees;  // distance to which real trees are drawn
uniform sampler2D tDetail; // see detail.js
uniform float uPixels;     // pixels that one metre covers at a distance of one metre
uniform vec4 uTile;

/** Relief of a rock face, seen from the side: blocks in three sizes, drawn out along the fall line. About 0 on average. */
float rockAt(vec2 f, float blur) {
  return textureLod(tDetail, f * vec2(1.0, 0.7) / 13.0, blur).a * 0.35 + textureLod(tDetail, f.yx * vec2(0.6, 1.0) / 47.0, max(0.0, blur - 1.8)).a * 0.4
    + textureLod(tDetail, f * vec2(1.0, 0.55) / 173.0, max(0.0, blur - 3.7)).a * 0.25 - 0.5;
}

/** Height of the fine structure in two sizes laid at an angle, so that the eye finds no repetition. */
float patternAt(vec2 xz, vec4 kind, vec2 dx, vec2 dy) {
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8) / 43.0;
  return dot(textureGrad(tDetail, xz / 7.7, dx / 7.7, dy / 7.7), kind) * 0.6 + dot(textureGrad(tDetail, turn * xz, turn * dx, turn * dy), kind) * 0.4 - 0.5;
}

void main() {
  vec4 surface = texture(tSurface, vUv);
  vec4 albedo = texture(tAlbedo, vUv);
  if (uFade < 1.0) {
    vec2 uv = uInParent.xy + vUv * uInParent.z;
    surface = mix(texture(tParentSurface, uv), surface, uFade);
    albedo = mix(texture(tParentAlbedo, uv), albedo, uFade);
  }
  vec3 world = unbend(vRel) + uEye;
  float dist = length(vRel);
  vec3 dx = dFdx(world);
  vec3 dy = dFdy(world);
  vec3 toEye = -vRel / dist;
  vec3 n = vec3((surface.x * 255.0 - 128.0) / 127.0, 0.0, (surface.y * 255.0 - 128.0) / 127.0);
  n.y = sqrt(max(0.02, 1.0 - dot(n.xz, n.xz)));
  float hollow = surface.a * 255.0 / 128.0 - 1.0;
  float water = smoothstep(0.35, 0.65, surface.z);
  float forest = albedo.a;
  float open = openness(world.xz);

  vec3 c = albedo.rgb;
  float near = 1.0 - smoothstep(300.0, 2200.0, dist);
  float cliff = (1.0 - smoothstep(0.5, 0.78, n.y)) * (1.0 - smoothstep(1500.0, 4500.0, dist)) * (1.0 - forest);
  // What the photo shows here decides which fine structure continues it.
  float grain = 0.5;
  if (near > 0.0 && water < 1.0) {
    float green = smoothstep(0.0, 0.18, (c.g - max(c.r, c.b)) / (c.g + 0.02));
    float stony = max(cliff, smoothstep(0.86, 0.72, n.y) * (1.0 - green) * (1.0 - forest));
    vec4 kind = vec4(green, 1.0 - green, 0.0, 0.0);
    kind = mix(kind, vec4(0, 0, 1, 0), forest);
    kind = mix(kind, vec4(0, 0, 0, 1), stony);
    float here = patternAt(world.xz, kind, dx.xz, dy.xz);
    // Streets and roofs are grey and smooth.
    float smoothness = (1.0 - smoothstep(0.02, 0.09, max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b))) * (1.0 - stony) * (1.0 - forest);
    float force = near * (1.0 - 0.75 * smoothness);
    float close = force * (1.0 - smoothstep(120.0, 700.0, dist));
    if (close > 0.0) {
      vec2 slope = vec2(patternAt(world.xz + vec2(0.12, 0.0), kind, dx.xz, dy.xz), patternAt(world.xz + vec2(0.0, 0.12), kind, dx.xz, dy.xz)) - here;
      n = normalize(n - vec3(slope.x, 0.0, slope.y) * close * mix(1.5, 2.6, stony));
    }
    c *= 1.0 + here * force * mix(1.1, 1.5, max(stony, forest));
    grain = here + 0.5;
  }
  c = mix(vec3(luma(c)), c, 0.8);
  // Shade in the photo is blue from the sky; here the sky adds its own blue.
  c.b -= max(0.0, c.b - max(c.r, c.g)) * 0.85;

  // The photo shows crowns; under the trees that stand here lie needles, leaves and moss.
  float under = forest * (1.0 - smoothstep(uTrees * 0.6, uTrees * 0.9, dist)) * (1.0 - cliff);
  c = mix(c, mix(vec3(0.052, 0.04, 0.022), vec3(0.03, 0.045, 0.014), smoothstep(0.35, 0.65, noise2(world.xz * 0.06))) * (0.55 + 0.9 * grain) * clamp(luma(c) / 0.035, 0.45, 1.5), under * 0.7);

  // A photo taken from above says little about cliffs. Their detail is made of layers and cracks.
  if (cliff > 0.0) {
    // The photo is stretched down the face, so only its colour averaged over some 6 m stays.
    vec3 tone = textureLod(tAlbedo, vUv, max(0.0, log2(6.0 * 512.0 / uTile.z))).rgb;
    // Seen from the side it looks to; the border between the two sides is ragged, so that no line shows.
    float ragged = 0.5 + 0.7 * noise2(world.xz * 0.09 + world.y * 0.05) + 0.5 * noise2(world.xz * 0.7 + world.y * 0.4);
    bool east = abs(n.x) * ragged > abs(n.z);
    vec2 face = east ? world.zy : world.xy;
    // The size of the copy is worked out from the distance: with derivatives this one line doubled the cost of all ground.
    float blur = max(0.0, log2(dist / uPixels * 20.0)); // 20 texels in a metre
    float fade = 1.0 - smoothstep(1500.0, 4500.0, dist);
    float step_ = max(0.35, dist / uPixels * 1.5);
    float here = rockAt(face, blur);
    vec2 slope = (vec2(rockAt(face + vec2(step_, 0.0), blur), rockAt(face + vec2(0.0, step_), blur)) - here) / step_;
    vec3 rough = east ? vec3(0.0, slope.y, slope.x) : vec3(slope.x, slope.y, 0.0);
    n = normalize(n - rough * cliff * 3.2 * fade);
    // Ledges hold a little grass, faces are bare and grey, wet streaks run down.
    float patchy = noise2(face * vec2(0.045, 0.02));
    vec3 rock = mix(vec3(luma(tone)), tone, 0.35 + 0.5 * smoothstep(0.35, 0.75, n.y + (patchy - 0.5) * 0.4)) * (0.72 + 0.6 * patchy);
    c = mix(c, rock * max(0.25, 1.0 + here * 2.7), cliff * 0.92);
  }

  // Beyond the drawn trees a forest is a rough carpet of crowns.
  float carpet = forest * smoothstep(uTrees * 0.75, uTrees, dist);
  if (carpet > 0.0) {
    vec2 q = world.xz * 0.11;
    float e = 0.7;
    vec2 slope = vec2(noise2(q + vec2(e, 0)) - noise2(q - vec2(e, 0)), noise2(q + vec2(0, e)) - noise2(q - vec2(0, e)));
    float fade = 1.0 - smoothstep(6000.0, 14000.0, dist);
    n = normalize(n + vec3(-slope.x, 0.0, -slope.y) * 0.9 * carpet * fade);
  }
  if (uAutumn > 0.0) {
    float conifer = smoothstep(850.0, 1100.0, world.y);
    float kind = noise2(world.xz * 0.013) * 0.6 + noise2(world.xz * 0.09) * 0.4;
    vec3 leaves = luma(c) * mix(vec3(1.7, 1.05, 0.28), vec3(2.0, 0.72, 0.25), smoothstep(0.35, 0.7, kind));
    c = mix(c, leaves, uAutumn * forest * (1.0 - conifer) * smoothstep(0.2, 0.55, kind) * 0.75);
  }

  // Seen from above a crown is half in its own shade; drawn trees are lifted the same way.
  c *= mix(1.0, 1.65, carpet);

  float cover = 0.0;
  if (uSnow > 0.0) {
    float patchy = noise2(world.xz * 0.02) * 0.5 + noise2(world.xz * 0.13) * 0.3 + noise2(world.xz * 0.7) * 0.2 * near;
    cover = smoothstep(0.52, 0.74, n.y + (patchy - 0.4) * 0.22 - hollow * 0.22 + clamp((world.y - 700.0) / 9000.0, 0.0, 0.12));
    // Fields disappear under the snow, crowns keep some green, roads and yards stay a little grey.
    float speckle = noise2(world.xz * 0.16) * 0.6 + noise2(world.xz * 0.5) * 0.4;
    float crowns = mix(1.0, smoothstep(0.3, 0.75, speckle) * 0.75, carpet);
    cover *= crowns * uSnow;
    c = mix(mix(c, vec3(luma(c)), 0.45) * 0.8, SNOW * (0.93 + 0.1 * grain), cover * (1.0 - 0.12 * smoothstep(0.1, 0.3, luma(c)) * (1.0 - smoothstep(0.3, 0.5, luma(c)))));
  }

  vec3 sun = sunOn(vRel, world + n * 0.5);
  float occlusion = open * clamp(1.0 + min(hollow, 0.0) * 0.9, 0.35, 1.0);
  float facing = max(0.0, dot(n, uSun));
  vec3 light = sun * facing + ambient(n) * occlusion;
  // Light passing through the snow softens the edge of the shade.
  light += sun * cover * 0.06;
  vec3 color = c * light / PI;
  if (cover > 0.0) {
    vec3 h = normalize(uSun + toEye);
    float flake = hash1(floor(world.xz * 2.2));
    color += sun * cover * near * step(0.985, flake) * pow(max(0.0, dot(n, h)), 24.0) * 0.8;
  }

  outColor = vec4(color, 1.0);
}`;

/**
 * Water is a second, small program drawn over the ground of tiles that have any. In one program with the ground
 * the two cost twice as much as apart.
 */
const WATER_FRAGMENT = `${FRAGMENT_HEAD}
in vec2 vUv;
in vec3 vRel;
uniform sampler2D tSurface;
uniform sampler2D tAlbedo;
uniform sampler2D tParentSurface;
uniform sampler2D tParentAlbedo;
uniform vec3 uInParent;
uniform float uFade;

/**
 * What a ray leaving the water sees: hills if it hits any, sky otherwise.
 */
vec3 reflection(vec3 from, vec3 d) {
  float t = 25.0;
  float last = 0.0;
  bool hit = false;
  for (int i = 0; i < 16; i++) {
    vec3 p = from + d * t;
    if (groundAt(p.xz) > p.y) { hit = true; break; }
    last = t;
    t *= 1.42;
  }
  // Find the slope itself between the last two steps, or neighbouring rays disagree about what they hit.
  for (int k = 0; k < 5 && hit; k++) {
    float between = (last + t) * 0.5;
    vec3 m = from + d * between;
    if (groundAt(m.xz) > m.y) t = between; else last = between;
  }
  vec3 sky = skyColor(d, uEye.y * 1e-3);
  if (!hit) return sky;
  vec3 q = from + d * t;
  vec3 light = ambient(normalize(vec3(-d.x, 0.6, -d.z))) + sunlight(q.y * 1e-3) * terrainShadowFast(q + vec3(0, 15, 0)) * max(0.0, dot(normalize(vec3(-d.x, 0.5, -d.z)), uSun));
  vec3 hill = mix(vec3(0.045, 0.06, 0.035), SNOW * 0.7, uSnow) * light / PI;
  return mix(hill, sky, 1.0 - exp(-t / 14000.0));
}

void main() {
  vec2 uv = uInParent.xy + vUv * uInParent.z;
  float level = texture(tSurface, vUv).z;
  if (uFade < 1.0) level = mix(texture(tParentSurface, uv).z, level, uFade);
  float water = smoothstep(0.35, 0.65, level);
  if (water <= 0.0) discard;
  vec4 albedo = texture(tAlbedo, vUv);
  if (uFade < 1.0) albedo = mix(texture(tParentAlbedo, uv), albedo, uFade);
  vec3 world = unbend(vRel) + uEye;
  float dist = length(vRel);
  vec3 toEye = -vRel / dist;
  float near = 1.0 - smoothstep(300.0, 2200.0, dist);
  vec3 sun = sunOn(vRel, world + vec3(0, 0.5, 0));
  vec2 wind = world.xz * 0.09 + uTime * vec2(0.35, 0.2);
  float e = 0.12;
  float calm = mix(0.030, 0.012, smoothstep(400.0, 4000.0, dist));
  vec2 slope = vec2(noise2(wind + vec2(e, 0)) - noise2(wind - vec2(e, 0)), noise2(wind + vec2(0, e)) - noise2(wind - vec2(0, e)));
  wind = world.xz * 0.6 + uTime * vec2(-0.9, 0.7);
  slope += 0.5 * near * vec2(noise2(wind + vec2(e, 0)) - noise2(wind - vec2(e, 0)), noise2(wind + vec2(0, e)) - noise2(wind - vec2(0, e)));
  vec3 wn = normalize(vec3(-slope.x * calm * 4.0, 1.0, -slope.y * calm * 4.0));
  vec3 r = reflect(-toEye, wn);
  r.y = abs(r.y) + 0.002;
  r = normalize(r);
  float fresnel = 0.02 + 0.98 * pow(1.0 - max(0.0, dot(wn, toEye)), 5.0);
  vec3 body = (albedo.rgb * 0.45 + vec3(0.001, 0.006, 0.007)) * (sun * max(0.0, uSun.y) + ambient(vec3(0, 1, 0))) / PI;
  vec3 lake = mix(body, reflection(world, r), fresnel);
  float glint = pow(max(0.0, dot(r, uSun)), 900.0) * 60.0 + pow(max(0.0, dot(r, uSun)), 120.0) * 1.6;
  lake += sun * glint * fresnel;
  if (uSnow > 0.0) {
    // Lakes freeze; wind leaves bare ice in places.
    float bare = smoothstep(0.52, 0.72, fbm2(world.xz * 0.008, 4) + 0.1);
    vec3 ice = SNOW * 0.92 * (sun * max(0.0, uSun.y) + ambient(vec3(0, 1, 0))) / PI;
    lake = mix(lake, mix(ice, lake * 0.8 + ice * 0.22, bare), uSnow);
  }
  outColor = vec4(lake, water);
}`;

export function groundMaterial(shared, tile) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: GROUND_VERTEX, fragmentShader: GROUND_FRAGMENT, uniforms: { ...shared, ...tile } });
}

export function waterMaterial(shared, tile) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: GROUND_VERTEX, fragmentShader: WATER_FRAGMENT, uniforms: { ...shared, ...tile }, transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth });
}

/**
 * Square of quads with a skirt that hides gaps between levels of detail; z = 1 marks the skirt.
 * Corners are numbered 0..full, and only every `step`-th is used.
 */
export function groundGeometry(full, step) {
  const n = full / step;
  const position = [];
  const index = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) position.push(i * step, j * step, 0);
  const at = (i, j) => j * (n + 1) + i;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) index.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1));
  const edge = [];
  for (let i = 0; i < n; i++) edge.push([i, 0]);
  for (let j = 0; j < n; j++) edge.push([n, j]);
  for (let i = n; i > 0; i--) edge.push([i, n]);
  for (let j = n; j > 0; j--) edge.push([0, j]);
  const first = position.length / 3;
  for (const [i, j] of edge) position.push(i * step, j * step, 1);
  edge.forEach(([i, j], k) => {
    const next = (k + 1) % edge.length;
    const a = at(i, j);
    const b = at(...edge[next]);
    index.push(a, b, first + k, b, first + next, first + k);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  return geometry;
}

const THING_UNIFORMS = /* glsl */`
uniform vec4 uTile;
uniform vec3 uEye;
uniform float uGrow;
`;

const BUILDING_VERTEX = /* glsl */`
in vec4 data;
in vec3 color;
flat out vec3 vColor;
${THING_UNIFORMS}
out vec3 vRel;
out vec2 vPlace;
flat out vec3 vNormal;
flat out vec2 vCode;
${CURVE}
void main() {
  vec3 rel = position + vec3(uTile.x, -uEye.y, uTile.y);
  vRel = bend(rel);
  vNormal = normalize(normal);
  vPlace = data.xy;
  vCode = data.zw;
  vColor = pow(color, vec3(2.2));
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const BUILDING_FRAGMENT = `${FRAGMENT_HEAD}${MODELS}
in vec3 vRel;
in vec2 vPlace;
flat in vec3 vNormal;
flat in vec2 vCode;
flat in vec3 vColor;
uniform sampler2D tAlbedo;
uniform float uLamps;

// Share of a pixel (size w) covered by a rectangle with half sides \`half_\`, at p from its middle.
float inside(vec2 p, vec2 half_, vec2 w) { vec2 e = clamp((half_ - abs(p)) / w + 0.5, 0.0, 1.0); return e.x * e.y; }
// 1 for x between a and b.
float between(float x, float a, float b, float w) { return clamp((x - a) / w + 0.5, 0.0, 1.0) * clamp((b - x) / w + 0.5, 0.0, 1.0); }

/**
 * Colour of a wall at (metres along, metres up). Kinds as in tiles/style.js. The wall is \`len\` long and \`high\` up
 * to the eaves, so whole windows and whole floors are fitted into it. \`glass\` is how much glass is seen here.
 */
vec3 facade(vec2 p, int style, float len, float high, bool blank, float seed, vec3 paint, out float glass, out vec2 id) {
  vec2 w = max(fwidth(p), 1e-4);
  float seen = 1.0 - smoothstep(0.5, 1.7, max(w.x, w.y)); // from far away windows melt into the wall
  glass = 0.0;
  id = vec2(0.0);
  float seam = 0.0;
  if (style == 3 && len > 24.0) {
    // A long front in an old town is a row of houses, each painted in another year.
    float count = floor(len / (13.0 + 5.0 * seed));
    float k = clamp(floor(p.x / len * count), 0.0, count - 1.0);
    len /= count;
    p.x -= k * len;
    seam = 1.0 - smoothstep(0.05, 0.12 + w.x, min(p.x, len - p.x));
    float roll = hash1(vec2(k + 3.0, seed * 71.0));
    paint = mix(vec3(luma(paint)), paint, 0.5 + 0.8 * fract(roll * 7.3)) * mix(vec3(0.74, 0.76, 0.8), vec3(1.22, 1.12, 0.96), roll);
    seed = fract(seed + k * 0.377);
  }
  float vary = fract(seed * 17.3);
  // Ground floor, floor, width of a column, share of missing windows; window: width, height, sill.
  vec4 grid = vec4(2.9, 2.8, 3.4, 0.28);
  vec3 win = vec3(1.25, 1.35, 0.95);
  if (style == 1) { grid = high > 13.0 ? vec4(6.5, 6.5, 4.8, 0.12) : vec4(3.6, 3.4, 3.0, 0.15); win = high > 13.0 ? vec3(0.95, 3.6, 1.7) : vec3(1.0, 1.7, 1.0); }
  else if (style == 2) { grid = vec4(2.9, 2.75, 3.2, 0.03); win = vec3(1.95, 1.4, 0.85); }
  else if (style == 3) { grid = vec4(3.9, 3.35, 2.35, 0.04); win = vec3(1.05, 1.95, 0.75); }
  else if (style == 4) { grid = vec4(4.6, 4.2, 5.0, 0.3); win = vec3(3.9, 0.95, 2.7); }
  else if (style == 5) { grid = vec4(8.0, 8.0, 4.8, 0.08); win = vec3(1.25, 4.2, 2.2); }
  else if (style == 6) { grid = vec4(4.7, 4.5, 3.5, 0.0); win = vec3(1.4, 2.6, 0.95); }
  else if (style == 7) { grid = vec4(4.0, 3.5, 1.9, 0.0); win = vec3(1.45, 1.75, 0.95); }
  grid.z *= 0.88 + 0.3 * vary;
  win.xy *= 0.9 + 0.22 * fract(seed * 5.7);

  float rows = floor(max(0.0, high - grid.x - 0.4) / grid.y + 0.4);
  float tall = rows > 0.0 ? (high - grid.x - 0.4) / rows : high;
  bool ground = p.y < grid.x || rows < 1.0;
  bool gable = p.y > high;
  float row = ground ? 0.0 : 1.0 + floor((p.y - grid.x) / tall);
  float y = ground ? p.y : p.y - grid.x - (row - 1.0) * tall;
  float edge = style == 7 ? 0.2 : 0.7;
  float columns = max(1.0, floor((len - 2.0 * edge) / grid.z + 0.5));
  bool shop = ground && style == 3 && rows > 0.0;
  if (shop) { columns = max(1.0, floor(columns * 0.62)); win = vec3(2.3, 2.5, 0.45); }
  if (ground && style == 6) win.y *= 0.72;
  if (gable) { columns = 1.0; y = p.y - high; win = vec3(0.95, 1.15, 0.7); }
  float wide = (len - 2.0 * edge) / columns;
  float u = (p.x - edge) / wide;
  float column = floor(u);
  vec2 q = vec2((fract(u) - 0.5) * wide, y - win.z - win.y * 0.5); // from the middle of the window
  id = vec2(column, row);
  float roll = hash1(id + seed * 37.0);
  bool there = !blank && roll >= grid.w && column >= 0.0 && column < columns && wide > win.x + (style == 7 ? 0.02 : 0.25) && (gable ? style == 0 || style == 3 : row <= rows) && len > 2.2;

  // Dirt: broad patches, streaks washed down by rain, a damp foot.
  vec3 c = paint * (0.82 + 0.34 * noise2(vec2(p.x * 0.21, p.y * 0.17) + seed * 40.0));
  float share = blank ? 0.0 : win.x * win.y / (wide * tall) * (1.0 - grid.w);
  vec3 dark = vec3(0.035, 0.042, 0.05);
  if (seen <= 0.0) return mix(c, dark * 1.6, share * 0.8);
  float streak = noise2(vec2(p.x * 2.9, p.y * 0.22 + seed * 9.0));
  c *= 1.0 - (0.05 + 0.18 * smoothstep(5.0, 0.5, high - p.y)) * smoothstep(0.4, 0.95, streak) * seen;

  if (style == 1 || (blank && style == 3 && vary > 0.7)) {
    // Courses of brick close up, uneven firing from farther away. Some blank walls were never plastered.
    vec2 b = p / vec2(0.27, 0.085);
    b.x += 0.5 * mod(floor(b.y), 2.0);
    float close = 1.0 - smoothstep(0.02, 0.07, w.y);
    vec3 brick = style == 1 ? c : vec3(0.15, 0.1, 0.08) * (luma(c) / 0.3);
    if (close > 0.0) {
      float joint = max(1.0 - smoothstep(0.03, 0.09, fract(b.x)), 1.0 - smoothstep(0.08, 0.2, fract(b.y)));
      brick = mix(brick * (0.78 + 0.44 * hash1(floor(b))), vec3(0.32, 0.28, 0.24), joint * 0.5 * close);
    }
    c = brick * (0.82 + 0.36 * noise2(p * 0.9));
  }

  if (!blank && !gable) {
    if (style == 2) {
      // Blocks of flats: joints between slabs, loggias in columns, a calm stripe of colour as after insulation.
      float pick = hash1(vec2(column, seed * 57.0));
      float stripe = step(0.72, hash1(vec2(floor(column / 2.0), seed * 23.0))) * step(0.4, vary);
      vec3 tone = seed < 0.3 ? vec3(0.36, 0.25, 0.13) : seed < 0.55 ? vec3(0.27, 0.16, 0.12) : seed < 0.8 ? vec3(0.24, 0.26, 0.18) : vec3(0.2, 0.24, 0.29);
      c = mix(c, tone * (luma(c) / 0.3), stripe * 0.6);
      c *= 1.0 - 0.2 * seen * max(between(y, 0.0, 0.05, w.y), between(fract(u) * wide, 0.0, 0.05, w.x));
      if (pick > 0.6 && !ground && row <= rows) {
        // The hole of a loggia is dark at the top; its rail is lighter or of another colour.
        float hole = inside(vec2(q.x, y - tall * 0.5), vec2(wide * 0.45, tall * 0.44), w);
        float rail = between(y, 0.0, 1.05, w.y);
        c = mix(c, mix(c * (0.34 - 0.1 * y / tall), mix(paint, tone, 0.45) * (0.75 + 0.35 * roll), rail), hole * seen);
      }
    } else if (style == 3 || style == 6) {
      // Shop fronts below, a moulding over every floor, a light frame around each window.
      float plain = step(0.7, fract(seed * 29.0)); // stripped of ornament after the war
      if (ground) c *= style == 6 ? 0.8 - 0.14 * between(fract(p.y / 0.55), 0.0, 0.12, w.y / 0.55) * seen : mix(0.55, 0.85, fract(roll * 9.0) * 0.4 + vary * 0.6);
      else {
        float frame = inside(q - vec2(0.0, 0.06), win.xy * 0.5 + vec2(0.17, 0.2), w);
        float lintel = there && row < 2.5 ? inside(q - vec2(0.0, win.y * 0.5 + 0.34), vec2(win.x * 0.5 + 0.26, 0.1), w) : 0.0;
        c *= 1.0 + (0.2 * frame + 0.3 * lintel) * seen * (1.0 - plain) * (there ? 1.0 : 0.0);
        float belt = between(y, 0.0, 0.2, w.y) * (row < 1.5 ? 1.0 : 0.6 * (1.0 - plain));
        c *= 1.0 + belt * 0.22 * seen - 0.22 * seen * between(y, tall - 0.16, tall, w.y) * (1.0 - plain);
        if (style == 6) c *= 1.0 + 0.16 * seen * (1.0 - between(abs(q.x), 0.0, wide * 0.5 - 0.32, w.x));
      }
    } else if (style == 4) {
      float close = 1.0 - smoothstep(0.05, 0.2, w.x);
      c *= 1.0 - 0.14 * close * step(0.5, fract(p.x / 0.3));
      float gate = step(0.66, hash1(vec2(floor(p.x / 9.0), seed * 9.0))) * between(fract(p.x / 9.0) * 9.0, 2.6, 6.2, w.x) * between(p.y, 0.0, 3.7, w.y);
      c = mix(c, c * mix(0.45, 0.8, vary), gate * step(9.0, len));
    } else if (style == 7) {
      c = mix(c, c * 0.5, between(y, 0.1, 0.8, w.y) * step(0.5, vary));
    }
  }
  float foot = style == 4 ? 0.0 : between(p.y, -3.0, 0.55 + 0.4 * vary, w.y);
  c = mix(c, vec3(luma(c)) * 0.6, foot * 0.7);
  c *= 0.86 + 0.14 * smoothstep(0.0, 2.2, p.y + streak);
  if (!gable && style != 7) {
    // The cornice catches light and throws a shade under itself.
    float down = high - p.y;
    c *= 1.0 + 0.2 * between(down, 0.0, 0.3, w.y) * seen - (style == 3 || style == 6 ? 0.42 : 0.3) * between(down, 0.3, 0.8, w.y) * seen;
  }
  c *= 1.0 - 0.45 * seam;

  if (there) {
    float arch = style == 1 || style == 5 ? 0.45 : 0.0;
    vec2 size = win.xy * 0.5;
    float pane = inside(q, size, w);
    if (arch > 0.0) { float over = max(0.0, q.y - size.y + size.x * 1.3); pane *= clamp((size.x - length(vec2(q.x, over * 0.75))) / w.x + 0.5, 0.0, 1.0); }
    float mood = hash1(id * 1.7 + seed + 0.5);
    float other = fract(mood * 13.7);
    vec3 inner = dark * (0.7 + 1.3 * other);
    // Curtains, and blinds pulled down to different heights.
    if (style != 1 && style != 5 && style != 4) {
      if (mood < 0.4) inner = mix(inner, vec3(0.2, 0.195, 0.18), (shop ? 0.2 : 0.55) * step(0.18, abs(q.x) / win.x + 0.3 * step(0.2, mood)));
      if (mood > 0.72 && !shop) inner = mix(inner, (fract(mood * 5.1) < 0.6 ? vec3(0.4, 0.39, 0.37) : vec3(0.15, 0.13, 0.115)), step(size.y - win.y * (0.12 + 0.6 * other), q.y));
    }
    float bars = 1.0 - inside(vec2(abs(q.x) - size.x * 0.5, q.y), vec2(size.x * 0.5 - 0.055, size.y - 0.07), w);
    if (style == 3 || style == 6) bars = max(bars, between(q.y, size.y * 0.36, size.y * 0.36 + 0.07, w.y));
    vec3 wood = fract(seed * 43.0) < 0.75 ? vec3(0.42, 0.41, 0.39) : vec3(0.1, 0.065, 0.045);
    if (style == 4 || style == 7 || style == 1 || style == 5) wood *= 0.4;
    float fine = 1.0 - smoothstep(0.09, 0.3, w.x);
    inner = mix(inner, wood, mix(0.12, bars, fine));
    // The wall is thick: its edge shades the top and one side of the glass.
    inner *= 1.0 - 0.55 * between(size.y - q.y, 0.0, 0.17, w.y) - 0.25 * between(size.x - q.x, 0.0, 0.1, w.x);
    // Sill, and what the rain has washed off it.
    float below = -size.y - q.y;
    c *= 1.0 + 0.3 * between(below, 0.0, 0.09, w.y) * between(q.x, -size.x - 0.1, size.x + 0.1, w.x) * fine;
    c *= 1.0 - (0.12 + 0.2 * streak) * between(below, 0.09, 0.8, 0.3 + w.y) * between(q.x, -size.x, size.x, 0.12 + w.x);
    c = mix(mix(c, dark * 1.6, share * 0.8), mix(c, inner, pane), seen);
    glass = pane * seen * (1.0 - bars * fine) * (mood > 0.72 ? 0.5 : 1.0);
  } else c = mix(mix(c, dark * 1.6, share * 0.8), c, seen);
  return c;
}

/** Colour of a sloped roof. The photo gives only the general colour; tiles and seams follow the slope, found from the normal. */
vec3 slopedRoof(vec3 world, vec3 n, int cover, float seed, vec3 paint) {
  float flatness = length(n.xz);
  vec2 q = vec2(dot(world.xz, vec2(n.z, -n.x) / flatness), world.y / flatness); // metres along the eaves and up the slope
  vec2 w = max(fwidth(q), 1e-4);
  float size = max(w.x, w.y);
  // Old and new patches, dirt washed down the slope, moss.
  float broad = noise2(q * vec2(0.23, 0.31) + seed * 50.0);
  vec3 c = paint * (0.74 + 0.5 * broad);
  float near = 1.0 - smoothstep(0.35, 1.1, size);
  if (near <= 0.0) return c;
  float streak = noise2(q * vec2(2.3, 0.3) + seed * 20.0);
  c *= 1.0 + (streak - 0.5) * 0.22 * near;
  c = mix(c, vec3(0.05, 0.052, 0.036), smoothstep(0.62, 0.95, broad * 0.6 + streak * 0.5) * 0.4 * near * (cover == 1 ? 0.3 : 1.0));
  if (cover == 1) {
    // Sheets of metal with standing seams.
    float x = fract(q.x / 0.62) * 0.62;
    float fine = 1.0 - smoothstep(0.12, 0.4, w.x);
    c *= 0.95 + 0.1 * hash1(vec2(floor(q.x / 0.62), floor(q.y / 2.3))) + fine * (0.3 * between(x, 0.0, 0.05, w.x) - 0.45 * between(x, 0.05, 0.12, w.x));
  } else {
    vec2 tile = cover == 0 ? vec2(0.24, 0.36) : vec2(0.33, 0.24);
    float fine = 1.0 - smoothstep(0.1, 0.28, size);
    vec2 t = q / tile;
    if (cover == 2) t.x += 0.5 * mod(floor(t.y), 2.0);
    float one = hash1(floor(t));
    vec2 f = fract(t);
    // The lower edge of every row lies in front of the next one; clay tiles are rounded across.
    float shade = -0.42 * (1.0 - smoothstep(0.0, 0.22, f.y)) + 0.1 * f.y;
    if (cover == 0) shade += 0.24 * sin(f.x * 6.283);
    else shade -= 0.18 * (1.0 - smoothstep(0.0, 0.1, f.x));
    c *= 1.0 + fine * (shade + (one - 0.5) * 0.3);
    // Rows are still felt where single tiles are not.
    c *= 1.0 + 0.1 * (1.0 - fine) * near * (hash1(vec2(floor(q.y / 0.72), seed * 7.0)) - 0.5);
  }
  return c;
}

void main() {
  vec3 n = vNormal;
  vec3 world = unbend(vRel) + uEye;
  if (modelAt(world.xz) > 0.5) discard;
  // Half of all walls look away from the sun: for them there is no shadow to work out.
  float facing = dot(n, uSun);
  vec3 sun = facing > 0.0 ? sunOn(vRel + n * 0.6, world + n * 0.6) * facing : vec3(0.0);
  vec3 c;
  vec3 glow = vec3(0.0);
  float dist = length(vRel);
  int kind = int(mod(vCode.x + 0.5, 10.0));
  int more = int((vCode.x + 0.5) / 10.0);
  // Streets are full of light bounced off other walls, which is warmer than the sky.
  vec3 sky = ambient(n);
  sky = mix(vec3(luma(sky)), sky, 0.55);
  if (kind == 9) {
    vec3 photo = texture(tAlbedo, vPlace, 0.7).rgb * 1.1;
    if (n.y > 0.975) {
      // The photo stays on flat roofs, without its deep shadows, which belong to another hour.
      float level = luma(vColor);
      c = mix(vec3(luma(photo)), photo, 0.6);
      c *= clamp(luma(c), level * 0.72, level * 1.25) / max(luma(c), 0.004);
      c = mix(c, mix(vec3(level), vColor, 0.5), 0.35);
      if (dist < 900.0) c *= 0.84 + 0.32 * noise2(world.xz * 0.37 + vCode.y * 60.0); // patches of roofing felt
    }
    else c = slopedRoof(world, n, more, vCode.y, vColor);
    float cover = uSnow * smoothstep(0.35, 0.62, n.y) * (0.75 + 0.25 * noise2(world.xz * 0.4));
    c = mix(c, SNOW, cover);
  } else {
    float glass;
    vec2 id;
    float code = abs(vCode.y);
    float seed = (fract(code) - 0.02) / 0.96;
    c = facade(vPlace, kind, floor(code) * 0.1, float(more) * 0.25, vCode.y < 0.0, seed, vColor * 0.9, glass, id);
    c *= mix(0.72, 1.0, smoothstep(-1.0, 4.0, vPlace.y));
    if (glass > 0.0) {
      // No two panes hang alike, so each shows another piece of the sky or of the street.
      vec3 toEye = -vRel / dist;
      float tilt = hash1(id * 3.1 + seed * 13.0);
      vec3 r = reflect(-toEye, n);
      r.y += (tilt - 0.35) * 0.5;
      float fresnel = 0.04 + 0.3 * pow(1.0 - max(0.0, dot(n, toEye)), 4.0);
      vec3 seenThere = sky * 0.09;
      if (r.y > -0.12) seenThere = mix(seenThere, skyColor(normalize(vec3(r.x, abs(r.y) + 0.05, r.z)), uEye.y * 1e-3), smoothstep(-0.12, 0.1, r.y));
      glow = (seenThere * fresnel + vec3(1.0, 0.55, 0.2) * step(0.9, hash1(id + seed * 91.0)) * uLamps * 0.02) * glass;
    }
  }
  vec3 light = sun + sky * mix(1.05, 1.2, n.y * 0.5 + 0.5) * openness(world.xz);
  outColor = vec4(c * light / PI + glow, 1.0);
}`;

export function buildingMaterial(shared, tile) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: BUILDING_VERTEX, fragmentShader: BUILDING_FRAGMENT, uniforms: { ...shared, ...tile }, side: THREE.DoubleSide });
}

/** Same shapes seen from the sun, for the shadow map: only depth matters. */
export function buildingShadow(shared, tile) {
  // A guessed house hidden by a photographed model must not cast a shadow either.
  const fragmentShader = `precision highp float;\nprecision highp sampler2D;\nin vec3 vRel;\nout vec4 outColor;\nuniform vec3 uEye;\n${MODELS}\nvoid main() { if (modelAt(vRel.xz + uEye.xz) > 0.5) discard; outColor = vec4(1.0); }`;
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: BUILDING_VERTEX, fragmentShader, uniforms: { ...shared, ...tile }, side: THREE.DoubleSide });
}
