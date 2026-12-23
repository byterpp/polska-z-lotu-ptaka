// Materials of the ground and of what stands on it.
import * as THREE from 'three';
import { ATMOSPHERE, LIGHT, TERRAIN_MAPS, NOISE, CURVE, SHADE } from './glsl.js';

const FRAGMENT_HEAD = `precision highp float;
precision highp sampler2D;
out vec4 outColor;
${ATMOSPHERE}${LIGHT}${TERRAIN_MAPS}${NOISE}${CURVE}${SHADE}
uniform float uAutumn;
const vec3 SNOW = vec3(0.84, 0.88, 0.94);
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

const GROUND_VERTEX = /* glsl */`
precision highp sampler2D;
uniform sampler2D tHeight;
uniform sampler2D tParentHeight;
uniform vec4 uTile;     // corner relative to the camera (x, z), side, quads along a side
uniform vec3 uInParent; // where this tile lies in its parent (u, v, side), side 0 = no parent
uniform float uFade;
uniform vec3 uEye;
out vec2 vUv;
out vec3 vRel;
${CURVE}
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

/** What a ray leaving the water sees: hills if it hits any, sky otherwise. */
vec3 reflection(vec3 from, vec3 d) {
  vec3 sky = skyColor(d, uEye.y * 1e-3);
  float t = 25.0;
  float last = 0.0;
  for (int i = 0; i < 16; i++) {
    vec3 p = from + d * t;
    float ground = groundAt(p.xz);
    if (ground > p.y) {
      float mid = mix(last, t, 0.6);
      vec3 q = from + d * mid;
      vec3 light = ambient(normalize(vec3(-d.x, 0.6, -d.z))) + sunlight(q.y * 1e-3) * terrainShadowFast(q + vec3(0, 15, 0)) * max(0.0, dot(normalize(vec3(-d.x, 0.5, -d.z)), uSun));
      vec3 hill = mix(vec3(0.045, 0.06, 0.035), SNOW * 0.7, uSnow) * light / PI;
      return mix(hill, sky, 1.0 - exp(-mid / 14000.0));
    }
    last = t;
    t *= 1.42;
  }
  return sky;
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
  vec3 toEye = -vRel / dist;
  vec3 n = vec3((surface.x * 255.0 - 128.0) / 127.0, 0.0, (surface.y * 255.0 - 128.0) / 127.0);
  n.y = sqrt(max(0.02, 1.0 - dot(n.xz, n.xz)));
  float hollow = surface.a * 255.0 / 128.0 - 1.0;
  float water = smoothstep(0.35, 0.65, surface.z);
  float forest = albedo.a;
  float open = openness(world.xz);

  vec3 c = albedo.rgb;
  float near = 1.0 - smoothstep(300.0, 2200.0, dist);
  float grain = noise2(world.xz * 0.45) * 0.6 + noise2(world.xz * 1.7) * 0.4;
  c *= 1.0 + (grain - 0.5) * 0.35 * near;
  c = mix(vec3(luma(c)), c, 0.8);
  // Shade in the photo is blue from the sky; here the sky adds its own blue.
  c.b -= max(0.0, c.b - max(c.r, c.g)) * 0.85;

  // A photo taken from above says little about cliffs. Their detail is made of layers and cracks.
  float cliff = (1.0 - smoothstep(0.5, 0.78, n.y)) * (1.0 - smoothstep(1500.0, 4500.0, dist)) * (1.0 - forest);
  if (cliff > 0.0) {
    vec3 q = world * vec3(0.09, 0.2, 0.09);
    float e = 0.35;
    float here = noise3(q) + 0.5 * noise3(q * 2.7);
    vec3 slope = vec3(noise3(q + vec3(e, 0, 0)) + 0.5 * noise3(q * 2.7 + vec3(e, 0, 0)), noise3(q + vec3(0, e, 0)) + 0.5 * noise3(q * 2.7 + vec3(0, e, 0)), noise3(q + vec3(0, 0, e)) + 0.5 * noise3(q * 2.7 + vec3(0, 0, e))) - here;
    n = normalize(n - slope * cliff * 1.1);
    c = mix(c, mix(vec3(luma(c)), c, 0.6) * (0.55 + 0.6 * here), cliff * 0.8);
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

  if (water > 0.0) {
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
    color = mix(color, lake, water);
  }
  outColor = vec4(color, 1.0);
}`;

export function groundMaterial(shared, tile) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: GROUND_VERTEX, fragmentShader: GROUND_FRAGMENT, uniforms: { ...shared, ...tile } });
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
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const BUILDING_FRAGMENT = `${FRAGMENT_HEAD}
in vec3 vRel;
in vec3 vNormal;
in vec4 vData;
uniform sampler2D tAlbedo;
uniform float uLamps;
void main() {
  vec3 n = normalize(vNormal);
  vec3 world = unbend(vRel) + uEye;
  float seed = vData.w;
  vec3 sun = sunOn(vRel + n * 0.6, world + n * 0.6);
  vec3 c;
  vec3 glow = vec3(0.0);
  float dist = length(vRel);
  if (vData.z > 0.5) {
    c = texture(tAlbedo, vData.xy).rgb * 1.1;
    float cover = uSnow * smoothstep(0.35, 0.62, n.y) * (0.75 + 0.25 * noise2(world.xz * 0.4));
    c = mix(c, SNOW, cover);
  } else {
    // Plaster in a few shades, brick now and then, and a grid of windows.
    vec3 plaster = mix(vec3(0.62, 0.55, 0.43), vec3(0.58, 0.57, 0.54), fract(seed * 7.3));
    plaster = mix(plaster, vec3(0.66, 0.5, 0.3), step(0.8, fract(seed * 13.7)) * 0.7);
    c = mix(plaster, vec3(0.34, 0.15, 0.09), vData.z > 0.1 ? 1.0 : step(0.88, fract(seed * 3.1)));
    vec2 cell = vec2(vData.x / 2.7, vData.y / 3.2);
    vec2 f = fract(cell);
    vec2 id = floor(cell);
    float sharp = clamp(fwidth(cell.y) * 1.5, 0.02, 0.5);
    float pane = smoothstep(0.28 - sharp, 0.28 + sharp, f.x) * smoothstep(0.72 + sharp, 0.72 - sharp, f.x) * smoothstep(0.3 - sharp, 0.3 + sharp, f.y) * smoothstep(0.8 + sharp, 0.8 - sharp, f.y);
    pane *= step(0.0, vData.y) * (1.0 - smoothstep(0.35, 0.9, fwidth(cell.y)));
    c = mix(c, vec3(0.05, 0.06, 0.07), pane * 0.85);
    float lit = step(0.9, hash1(id + seed * 91.0));
    glow = vec3(1.0, 0.55, 0.2) * pane * lit * uLamps * 0.02;
    c *= mix(0.62, 1.0, smoothstep(-1.0, 5.0, vData.y));
  }
  vec3 light = sun * max(0.0, dot(n, uSun)) + ambient(n) * mix(0.75, 1.0, n.y * 0.5 + 0.5) * openness(world.xz);
  outColor = vec4(c * light / PI + glow, 1.0);
}`;

export function buildingMaterial(shared, tile) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: BUILDING_VERTEX, fragmentShader: BUILDING_FRAGMENT, uniforms: { ...shared, ...tile }, side: THREE.DoubleSide });
}

const TREE_BODY = /* glsl */`
in vec4 place;
in vec4 look;
${THING_UNIFORMS}
uniform float uTreeRange;
${CURVE}
vec3 treeVertex(out float keep) {
  vec3 root = place.xyz + vec3(uTile.x, -uEye.y, uTile.y);
  float dist = length(root);
  // Trees shrink into the ground near the end of their range instead of popping.
  keep = uGrow * (1.0 - smoothstep(uTreeRange * 0.8, uTreeRange, dist));
  float a = look.w * 6.283;
  mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec3 p = position;
  p.xz = turn * p.xz * (0.85 + 0.4 * fract(look.w * 7.7));
  return bend(root + p * place.w * keep);
}`;

const TREE_VERTEX = /* glsl */`
out vec3 vRel;
out vec3 vNormal;
out vec4 vLook;
out float vUp;
${TREE_BODY}
void main() {
  float keep;
  vRel = treeVertex(keep);
  float a = look.w * 6.283;
  vNormal = vec3(mat2(cos(a), sin(a), -sin(a), cos(a)) * normal.xz, normal.y).xzy;
  vLook = look;
  vUp = position.y;
  gl_Position = keep < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const TREE_FRAGMENT = `${FRAGMENT_HEAD}
in vec3 vRel;
in vec3 vNormal;
in vec4 vLook;
in float vUp;
uniform float uConifer;
void main() {
  vec3 n = normalize(vNormal);
  vec3 world = unbend(vRel) + uEye;
  // Close up, a smooth shape becomes a crown: clumps of leaves catch the light and the outline is ragged.
  float close = 1.0 - smoothstep(350.0, 1100.0, length(vRel));
  float clump = 0.5;
  if (close > 0.0) {
    vec3 q = world * mix(0.75, 1.1, uConifer);
    clump = noise3(q) * 0.6 + noise3(q * 2.7) * 0.4;
    float rim = abs(dot(n, normalize(vRel)));
    if (rim < close * (clump * 0.95 - 0.12)) discard;
    vec3 rough = vec3(noise3(q + 17.0), noise3(q + 43.0), noise3(q + 71.0)) - 0.5;
    n = normalize(n + rough * close * mix(2.0, 1.1, uConifer));
  }
  // The colour comes from the photo, where a crown is half in its own shade; hence the lift.
  vec3 c = pow(vLook.rgb, vec3(2.2));
  c = mix(vec3(luma(c)), c, 0.7);
  c = max(c, vec3(0.014, 0.02, 0.011)) * mix(1.7, 1.4, uConifer);
  if (uConifer < 0.5 && uAutumn > 0.0) {
    float kind = noise2(world.xz * 0.013) * 0.45 + vLook.w * 0.55;
    vec3 leaves = max(luma(c), 0.035) * mix(vec3(1.9, 1.15, 0.25), vec3(2.3, 0.7, 0.2), smoothstep(0.35, 0.8, kind));
    c = mix(c, leaves, uAutumn * smoothstep(0.15, 0.4, kind) * 0.85);
  }
  c *= mix(0.45, 1.1, smoothstep(0.0, 0.75, vUp)) * (0.8 + 0.4 * fract(vLook.w * 5.3)) * mix(1.0, 0.35 + 1.3 * clump, close * 0.85);
  if (uSnow > 0.0) {
    if (uConifer < 0.5) c = mix(c, vec3(0.13, 0.115, 0.1), uSnow * 0.8);
    float cover = smoothstep(0.42, 0.72, n.y + (noise2(world.xz * 1.1 + world.y * 0.8) - 0.42) * 0.75);
    c = mix(c, SNOW, cover * uSnow * mix(0.35, 0.78, uConifer));
  }
  vec3 sun = sunOn(vRel + n * 0.8, world);
  float facing = dot(n, uSun);
  // Leaves let light through, so a crown against the sun glows at its edge.
  float back = pow(max(0.0, dot(normalize(vRel), uSun)), 6.0) * 0.5;
  vec3 light = sun * (max(0.0, facing * 0.75 + 0.25) + back) + ambient(n) * mix(0.45, 1.0, smoothstep(0.0, 0.7, vUp)) * openness(world.xz);
  outColor = vec4(c * light / PI, 1.0);
}`;

export function treeMaterial(shared, tile, conifer) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: TREE_VERTEX, fragmentShader: TREE_FRAGMENT, uniforms: { ...shared, ...tile, uConifer: { value: conifer ? 1 : 0 } }, side: conifer ? THREE.DoubleSide : THREE.FrontSide });
}

/** Same shapes seen from the sun, for the shadow map: only depth matters. */
export function depthMaterials(shared, tile) {
  const fragmentShader = 'precision highp float;\nout vec4 outColor;\nvoid main() { outColor = vec4(1.0); }';
  const make = (vertexShader) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...shared, ...tile }, side: THREE.DoubleSide });
  return {
    building: () => make(BUILDING_VERTEX),
    tree: () => make(`${TREE_BODY}\nvoid main() { float keep; vec3 p = treeVertex(keep); gl_Position = keep < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0); }`),
  };
}

/** Unit-height tree shapes: a spruce of stacked skirts, and a round crown on a short trunk. */
export function treeGeometry(conifer) {
  const position = [];
  const normal = [];
  const push = (p, n) => { position.push(...p); normal.push(...n); };
  if (conifer) {
    const sides = 7;
    for (const [low, high, radius] of [[0.06, 0.52, 0.17], [0.3, 0.76, 0.125], [0.56, 1, 0.08]]) {
      for (let i = 0; i < sides; i++) {
        const [a, b] = [i, i + 1].map((k) => (k / sides) * Math.PI * 2 + low * 3);
        const wobble = (t) => radius * (0.88 + 0.24 * ((Math.sin(t * 5.1 + low * 40) + 1) / 2));
        const n = (t) => [Math.cos(t) * 0.86, 0.5, Math.sin(t) * 0.86];
        push([Math.cos(a) * wobble(a), low, Math.sin(a) * wobble(a)], n(a));
        push([0, high, 0], n((a + b) / 2));
        push([Math.cos(b) * wobble(b), low, Math.sin(b) * wobble(b)], n(b));
      }
    }
  } else {
    const rows = 4;
    const sides = 7;
    const point = (r, s) => {
      const t = (r / rows) * Math.PI;
      const a = ((s % sides) / sides) * Math.PI * 2 + r * 0.4;
      const lump = r === 0 || r === rows ? 1 : 0.86 + 0.28 * ((Math.sin((s % sides) * 12.9 + r * 4.1) + 1) / 2);
      const d = [Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a)];
      return { p: [d[0] * 0.3 * lump, 0.6 + d[1] * 0.4 * lump, d[2] * 0.3 * lump], n: d };
    };
    for (let r = 0; r < rows; r++) {
      for (let s = 0; s < sides; s++) {
        const [a, b, c, d] = [point(r, s), point(r, s + 1), point(r + 1, s + 1), point(r + 1, s)];
        if (r > 0) for (const q of [a, b, c]) push(q.p, q.n);
        if (r < rows - 1) for (const q of [a, c, d]) push(q.p, q.n);
      }
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normal), 3));
  return geometry;
}
