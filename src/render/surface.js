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
    vec3 q = world * vec3(0.09, 0.2, 0.09);
    float e = 0.35;
    float here = noise3(q) + 0.5 * noise3(q * 2.7);
    vec3 slope = vec3(noise3(q + vec3(e, 0, 0)) + 0.5 * noise3(q * 2.7 + vec3(e, 0, 0)), noise3(q + vec3(0, e, 0)) + 0.5 * noise3(q * 2.7 + vec3(0, e, 0)), noise3(q + vec3(0, 0, e)) + 0.5 * noise3(q * 2.7 + vec3(0, 0, e))) - here;
    // Cracks, laid over the steep face from the side it looks to.
    vec2 face = abs(n.x) > abs(n.z) ? world.zy : world.xy;
    // The size of the copy is worked out from the distance: with derivatives this one line doubled the cost of all ground.
    float blur = max(0.0, log2(dist / uPixels * 15.0)); // 15 texels in a metre
    float crack = (textureLod(tDetail, face / 17.0, blur).a * 0.55 + textureLod(tDetail, face.yx / 61.0, max(0.0, blur - 1.8)).a * 0.45 - 0.5) * (1.0 - smoothstep(900.0, 2600.0, dist));
    n = normalize(n - slope * cliff * 1.1);
    c = mix(c, mix(vec3(luma(c)), c, 0.6) * (0.55 + 0.6 * here) * (1.0 + crack * 1.7), cliff * 0.8);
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
out vec3 vColor;
${THING_UNIFORMS}
out vec3 vRel;
out vec3 vNormal;
out vec4 vData;
${CURVE}
void main() {
  vec3 rel = position + vec3(uTile.x, -uEye.y, uTile.y);
  vRel = bend(rel);
  vNormal = normal;
  vData = data;
  vColor = color;
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const BUILDING_FRAGMENT = `${FRAGMENT_HEAD}${MODELS}
in vec3 vRel;
in vec3 vNormal;
in vec4 vData;
in vec3 vColor;
uniform sampler2D tAlbedo;
uniform float uLamps;

// 1 inside [a, b], with an edge as soft as a pixel.
float band(float x, float a, float b, float soft) { return smoothstep(a - soft, a + soft, x) * smoothstep(b + soft, b - soft, x); }

/** Colour of a wall at (metres along, metres up). Kinds as in tiles/style.js. */
vec3 facade(vec2 p, int style, float seed, vec3 paint, out float glass, out vec2 id) {
  vec3 c = paint;
  vec2 w = max(fwidth(p), 1e-4);
  float seen = 1.0 - smoothstep(0.45, 1.6, max(w.x, w.y)); // from far away windows melt into the wall
  vec2 cell = vec2(2.9, 2.9);
  vec4 frame = vec4(0.3, 0.7, 0.32, 0.8); // window in its cell: left, right, bottom, top
  float skip = 0.0;
  if (style == 0) { cell = vec2(3.4, 2.8); frame = vec4(0.32, 0.68, 0.32, 0.78); skip = 0.35; }
  else if (style == 1) { cell = vec2(4.6, 6.5); frame = vec4(0.42, 0.58, 0.25, 0.8); skip = 0.15; }
  else if (style == 2) { cell = vec2(3.0, 2.8); frame = vec4(0.18, 0.82, 0.32, 0.82); }
  else if (style == 3) { cell = vec2(2.3, 3.6); frame = vec4(0.28, 0.72, 0.24, 0.8); }
  else if (style == 4) { cell = vec2(5.5, 4.5); frame = vec4(0.1, 0.9, 0.6, 0.82); skip = 0.45; }
  else { cell = vec2(4.4, 9.0); frame = vec4(0.38, 0.62, 0.22, 0.86); }
  vec2 q = p / cell;
  vec2 f = fract(q);
  id = floor(q);
  vec2 soft = clamp(w / cell, 0.004, 0.3);
  float base = smoothstep(0.75 + w.y, 0.65 - w.y, p.y);

  if (style == 1) {
    // Courses of brick close up, uneven firing from farther away.
    vec2 b = p / vec2(0.27, 0.085);
    b.x += 0.5 * mod(floor(b.y), 2.0);
    float close = 1.0 - smoothstep(0.02, 0.07, w.y);
    float joint = max(1.0 - smoothstep(0.03, 0.09, fract(b.x)), 1.0 - smoothstep(0.08, 0.2, fract(b.y)));
    c = mix(c, vec3(0.5, 0.44, 0.38), joint * close * 0.55);
    c *= 0.86 + 0.28 * mix(noise2(p * 0.7), hash1(floor(b)), close * 0.6);
  } else if (style == 2) {
    // Blocks of flats: joints between slabs, loggias in columns, a stripe of colour as after insulation.
    float column = hash1(vec2(id.x, seed * 57.0));
    float loggia = step(0.62, column);
    float accent = step(0.8, hash1(vec2(floor(id.x / 3.0), seed * 23.0)));
    // Honey, brick, olive or pale blue: what Polish estates are really painted with.
    float pick = fract(seed * 5.3);
    vec3 tone = pick < 0.35 ? vec3(0.62, 0.42, 0.18) : pick < 0.6 ? vec3(0.5, 0.24, 0.16) : pick < 0.82 ? vec3(0.4, 0.44, 0.24) : vec3(0.32, 0.42, 0.52);
    c = mix(c, mix(paint, tone, 0.55), accent * 0.75);
    c *= 1.0 - 0.16 * seen * max(1.0 - smoothstep(0.0, 0.02 + soft.y, f.y), 1.0 - smoothstep(0.0, 0.015 + soft.x, f.x));
    float hole = loggia * band(f.x, 0.06, 0.94, soft.x) * band(f.y, 0.36, 0.95, soft.y);
    c = mix(c, c * 0.42, hole * seen);
    c = mix(c, c * 0.88, loggia * band(f.x, 0.06, 0.94, soft.x) * band(f.y, 0.03, 0.36, soft.y) * seen);
  } else if (style == 3) {
    // Tenements: shop fronts below, a moulding over every floor, a frame around each window.
    float shops = smoothstep(3.6 + w.y, 3.5 - w.y, p.y);
    c = mix(c, c * 0.72, shops);
    c = mix(c, min(vec3(1.0), paint * 1.18), band(f.y, 0.93, 1.0, soft.y) * seen * (1.0 - shops));
    c = mix(c, min(vec3(1.0), paint * 1.22), band(f.x, frame.x - 0.07, frame.y + 0.07, soft.x) * band(f.y, frame.z - 0.05, frame.w + 0.06, soft.y) * seen * (1.0 - shops));
    if (p.y < 3.6) { cell = vec2(3.4, 3.6); q = p / cell; f = fract(q); id = floor(q); frame = vec4(0.1, 0.9, 0.1, 0.78); }
  } else if (style == 4) {
    float close = 1.0 - smoothstep(0.05, 0.2, w.x);
    c *= 1.0 - 0.14 * close * step(0.5, fract(p.x / 0.3));
    float gate = step(0.72, hash1(vec2(floor(p.x / 11.0), seed * 9.0))) * band(fract(p.x / 11.0), 0.3, 0.68, w.x / 11.0) * smoothstep(3.8 + w.y, 3.7 - w.y, p.y);
    c = mix(c, c * 0.5, gate);
  } else c *= 0.94 + 0.12 * noise2(p * 0.8);
  if (style != 4) c = mix(c, vec3(luma(c)) * 0.62, base * 0.75);
  c *= 0.94 + 0.1 * noise2(vec2(p.x * 0.25, p.y * 0.12) + seed * 40.0); // weather

  float there = step(skip, hash1(id + seed * 37.0)) * step(0.3, p.y);
  float pane = band(f.x, frame.x, frame.y, soft.x) * band(f.y, frame.z, frame.w, soft.y) * there;
  if (style == 1 || style == 5) pane *= smoothstep(0.03, 0.0, length(max(vec2(abs(f.x - 0.5) - (frame.y - 0.5) * 0.2, (f.y - frame.w + 0.1) * 0.8), 0.0)) - (frame.y - 0.5)); // arched top
  float bar = max(1.0 - smoothstep(0.012, 0.012 + soft.x, abs(f.x - 0.5)), 0.0) * step(max(w.x, w.y), 0.12);
  vec3 dark = mix(vec3(0.045, 0.055, 0.065), vec3(0.16, 0.18, 0.2), hash1(id * 1.7 + seed));
  dark = mix(dark, vec3(0.75), bar * 0.8);
  // Far away the average of wall and glass is kept, so that a block does not turn plain.
  float share = (frame.y - frame.x) * (frame.w - frame.z) * (1.0 - skip);
  c = mix(mix(c, dark, share * 0.7), mix(c, dark, pane * 0.92), seen);
  glass = pane * seen;
  return c;
}
void main() {
  vec3 n = normalize(vNormal);
  vec3 world = unbend(vRel) + uEye;
  if (modelAt(world.xz) > 0.5) discard;
  float seed = vData.w;
  vec3 sun = sunOn(vRel + n * 0.6, world + n * 0.6);
  vec3 c;
  vec3 glow = vec3(0.0);
  float dist = length(vRel);
  if (vData.z > 8.5) {
    c = texture(tAlbedo, vData.xy).rgb * 1.1;
    float cover = uSnow * smoothstep(0.35, 0.62, n.y) * (0.75 + 0.25 * noise2(world.xz * 0.4));
    c = mix(c, SNOW, cover);
  } else {
    float glass;
    vec2 id;
    vec3 paint = pow(vColor, vec3(2.2)) * 0.82;
    c = facade(vData.xy, int(vData.z + 0.5), seed, paint, glass, id);
    float lit = step(0.9, hash1(id + seed * 91.0));
    glow = vec3(1.0, 0.55, 0.2) * glass * lit * uLamps * 0.02;
    c *= mix(0.72, 1.0, smoothstep(-1.0, 4.0, vData.y));
  }
  // Streets are full of light bounced off other walls, which is warmer than the sky.
  vec3 sky = ambient(n);
  sky = mix(vec3(luma(sky)), sky, 0.55);
  vec3 light = sun * max(0.0, dot(n, uSun)) + sky * mix(1.05, 1.2, n.y * 0.5 + 0.5) * openness(world.xz);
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
