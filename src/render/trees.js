// Trees. Up close each one is a model with leaves; farther away it is a card with a picture of that model,
// taken at the start from 64 directions together with normals and depth, so it is lit like the model itself.
import * as THREE from 'three';
import { SPECIES, SPECIES_COUNT } from '../tiles/trees.js';
import { BALL, growPlants, leafTexture } from './flora.js';
import { CURVE } from './glsl.js';
import { FRAGMENT_HEAD, MODELS } from './surface.js';

const VIEWS = 8; // directions along each side of the unfolded half of a sphere
const COLUMNS = 4;
const ROWS = Math.ceil(SPECIES_COUNT / COLUMNS);
const EVERY = 4; // frames between choosing the trees that are near

/** Directions of the upper half of a sphere unfolded into a square, and the plane of a picture taken from one. */
const OCTAHEDRON = /* glsl */`
const float VIEWS = ${VIEWS}.0;
const float BALL = ${BALL};
vec3 viewOf(vec2 cell) {
  vec2 e = cell / (VIEWS - 1.0) * 2.0 - 1.0;
  vec2 t = vec2(e.x + e.y, e.x - e.y) * 0.5;
  return normalize(vec3(t.x, 1.0 - abs(t.x) - abs(t.y), t.y));
}
vec2 cellOf(vec3 d) {
  d.y = max(d.y, 0.0);
  vec2 p = d.xz / (abs(d.x) + d.y + abs(d.z));
  return (vec2(p.x + p.y, p.x - p.y) * 0.5 + 0.5) * (VIEWS - 1.0);
}
vec3 rightOf(vec3 d) { return d.y > 0.999 ? vec3(1, 0, 0) : normalize(cross(vec3(0, 1, 0), d)); }
`;

const PLACE = /* glsl */`
in vec4 place; // root and height
in vec4 look;  // colour, chance
in float kind;
uniform vec4 uTile;
uniform vec3 uEye;
uniform float uGrow;
uniform float uTreeRange;
uniform float uNear;
uniform float uTime;
${CURVE}${MODELS}
/** How much of its size a tree has: it shrinks into the ground at the end of its range instead of popping. */
float keepOf(vec3 root) {
  float range = min(uTreeRange, place.w * 300.0);
  return uGrow * (1.0 - smoothstep(range * 0.8, range, length(root))) * step(modelAt(root.xz + uEye.xz), 0.5);
}
/** Every tree has its own girth. */
float girthOf() { return 0.8 + 0.42 * fract(look.w * 37.7); }
mat2 turnOf() { float a = look.w * 6.283; return mat2(cos(a), sin(a), -sin(a), cos(a)); }
vec2 windAt(vec3 root) {
  vec2 p = root.xz + uEye.xz;
  float gust = 0.5 + 0.5 * sin(uTime * 0.7 + p.x * 0.021 + p.y * 0.013);
  return vec2(sin(uTime * 1.7 + p.x * 0.11 + look.w * 6.0), cos(uTime * 1.3 + p.y * 0.13 + look.w * 4.0)) * (0.003 + 0.007 * gust);
}
`;

/** Colour and light of a point of a tree. `shade` is brightness of the leaves and how deep in the crown they are. */
const TREE_LIGHT = /* glsl */`
bool isKind(float kind, float from, float to) { return kind > from - 0.5 && kind < to + 0.5; }
vec3 litTree(vec3 rel, vec3 n, float up, float shade, float wood, vec4 look, float kind) {
  vec3 world = unbend(rel) + uEye;
  float needles = isKind(kind, ${SPECIES.spruce[0]}.0, ${SPECIES.pine.at(-1)}.0) ? 1.0 : 0.0;
  bool isPine = isKind(kind, ${SPECIES.pine[0]}.0, ${SPECIES.pine.at(-1)}.0);
  bool isBirch = isKind(kind, ${SPECIES.birch[0]}.0, ${SPECIES.birch.at(-1)}.0);
  bool isGrass = isKind(kind, ${SPECIES.grass[0]}.0, ${SPECIES.grass.at(-1)}.0);
  // The colour comes from the photo, where a crown is half in its own shade; hence the lift.
  vec3 c = pow(look.rgb, vec3(2.2));
  // A grey pixel is a gap or a shadow, not a grey tree.
  c = mix(luma(c) * vec3(0.8, 1.12, 0.42), c, smoothstep(0.0, 0.35, (c.g - max(c.r, c.b)) / (c.g + 0.003)) * 0.6 + 0.2);
  c.r = min(c.r, c.g * 0.74);
  c.b = max(c.b, c.g * 0.3);
  c = max(c, vec3(0.014, 0.02, 0.009));
  c *= min(1.0, 0.085 / luma(c)); // sunlit or pale things next to a tree leak into its colour
  // No two trees are of one green: some are yellowish, some dull or bluish, some simply darker.
  float tint = fract(look.w * 11.3);
  c = mix(vec3(luma(c)) * vec3(1.03, 1.04, 0.72), c, 0.62 + 0.25 * fract(look.w * 23.9));
  c *= mix(vec3(0.86, 0.95, 0.98), vec3(1.2, 1.04, 0.78), tint);
  if (isBirch) c *= vec3(1.12, 1.12, 0.9);
  if (needles > 0.5) c *= isPine ? vec3(1.15, 1.15, 1.2) : vec3(1.25);
  if (needles < 0.5 && uAutumn > 0.0) {
    float hue = noise2(world.xz * 0.013) * 0.45 + look.w * 0.55;
    if (isBirch) hue = 0.3 + 0.2 * look.w;
    vec3 leaves = max(luma(c), 0.035) * (isGrass ? vec3(1.35, 1.1, 0.5) : mix(vec3(1.9, 1.15, 0.25), vec3(2.3, 0.7, 0.2), smoothstep(0.35, 0.8, hue)));
    c = mix(c, leaves, uAutumn * smoothstep(0.15, 0.4, hue) * 0.85);
  }
  c *= (0.05 + shade * (1.7 + shade * 2.7)) * (0.62 + 0.72 * fract(look.w * 5.3)) * (isGrass ? 0.62 : 1.0);
  if (uSnow > 0.0 && needles < 0.5) c = mix(c, vec3(0.13, 0.115, 0.1) * (0.5 + shade), uSnow * 0.8);
  vec3 bark = isBirch ? vec3(0.5, 0.48, 0.44) : isPine ? mix(vec3(0.075, 0.058, 0.045), vec3(0.105, 0.072, 0.047), smoothstep(0.4, 0.65, up)) : vec3(0.085, 0.068, 0.052);
  c = mix(c, bark * (0.16 + shade * 0.95), wood);
  if (uSnow > 0.0) {
    float cover = smoothstep(0.35, 0.75, n.y + (shade - 0.32) * 0.9);
    c = mix(c, SNOW, cover * uSnow * mix(0.4, 0.82, needles) * (1.0 - wood * 0.8));
  }
  vec3 sun = sunOn(rel + n * 0.5, world);
  float facing = dot(n, uSun);
  // Leaves let light through, so a crown against the sun glows, most of all where it is thin.
  float back = pow(max(0.0, dot(normalize(rel), uSun)), 5.0) * (0.25 + shade * 0.9) * (1.0 - wood);
  // Light under and between trees has been through leaves, so it is less blue than the sky.
  vec3 sky = ambient(n);
  sky = mix(luma(sky) * vec3(1.02, 1.02, 0.86), sky, 0.4);
  vec3 light = sun * (max(0.0, facing * 0.72 + 0.28) + back) + sky * mix(0.55, 1.0, smoothstep(0.0, 0.7, up)) * openness(world.xz);
  return c * light / PI;
}
`;

const CARD_VERTEX = `precision highp float;
precision highp sampler2D;
in vec2 corner;
${PLACE}${OCTAHEDRON}
uniform vec3 uSun;
uniform float uPixels; // height of a thing in pixels times its distance, for one metre
uniform float uFrame;  // pixels of one picture
out vec3 vRel;
out vec2 vUv0;
out vec2 vUv1;
out vec2 vUv2;
flat out vec2 vCell0;
flat out vec2 vCell1;
flat out vec2 vCell2;
flat out vec3 vShare;
flat out vec4 vLook;
flat out float vKind;
flat out float vLod;
flat out float vFar;
flat out vec3 vToEye; // times size
out float vUp;
void main() {
  vec3 root = place.xyz + vec3(uTile.x, -uEye.y, uTile.y);
  float keep = keepOf(root);
  float size = place.w * keep;
  vec3 middle = root + vec3(0, 0.5 * size, 0);
  float dist = length(middle);
#ifdef DEPTH
  vec3 toEye = uSun;
  vFar = 1.0;
#else
  vec3 toEye = -middle / dist;
  vFar = smoothstep(uNear * 0.82, uNear, length(root));
#endif
  if (keep < 0.02 || vFar <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  mat2 turn = turnOf();
  vec3 d = vec3(toEye.xz * turn, toEye.y).xzy; // direction as the tree sees it
  d = normalize(vec3(d.x, max(d.y, 0.0), d.z));
  vec3 right = rightOf(d);
  vec3 p = (right * corner.x + cross(d, right) * corner.y) * BALL;
  vUp = 0.5 + p.y;

  // The three pictures taken from the closest directions, and how much each of them counts.
  vec2 g = clamp(cellOf(d), vec2(0.0), vec2(VIEWS - 1.001));
  vec2 i = floor(g);
  vec2 f = g - i;
  bool low = f.x + f.y < 1.0;
  vCell0 = low ? i : i + 1.0;
  vCell1 = i + vec2(1, 0);
  vCell2 = i + vec2(0, 1);
  vShare = low ? vec3(1.0 - f.x - f.y, f.x, f.y) : vec3(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x);
  // A tree of a few dozen pixels does well with the closest picture alone.
  vLod = clamp(log2(uFrame * dist / (uPixels * size * 2.0 * BALL)), 0.0, 3.0);
  bool single = vLod > 0.9;
#ifdef ONE
  single = true;
#endif
  if (single) {
    if (vShare.y > vShare.x && vShare.y > vShare.z) vCell0 = vCell1; else if (vShare.z > vShare.x) vCell0 = vCell2;
    vShare = vec3(1, 0, 0);
  }
  vec3 a = viewOf(vCell0);
  vec3 r = rightOf(a);
  vUv0 = vec2(dot(p, r), dot(p, cross(a, r))) / BALL * 0.5 + 0.5;
  a = viewOf(vCell1);
  r = rightOf(a);
  vUv1 = vec2(dot(p, r), dot(p, cross(a, r))) / BALL * 0.5 + 0.5;
  a = viewOf(vCell2);
  r = rightOf(a);
  vUv2 = vec2(dot(p, r), dot(p, cross(a, r))) / BALL * 0.5 + 0.5;

  vLook = look;
  vKind = kind;
  vToEye = toEye * size * BALL;
  vec2 sway = windAt(root) * vUp * vUp;
  p.xz = turn * p.xz * girthOf() + sway;
  vRel = bend(middle + p * size);
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const ATLAS = /* glsl */`
uniform sampler2D tNormals;
uniform sampler2D tShades;
in vec2 vUv0;
in vec2 vUv1;
in vec2 vUv2;
flat in vec2 vCell0;
flat in vec2 vCell1;
flat in vec2 vCell2;
flat in vec3 vShare;
flat in float vKind;
flat in float vLod;
vec2 atlas(vec2 uv, vec2 cell) {
  uv = clamp(uv, 0.01, 0.99);
  vec2 sheet = vec2(mod(vKind + 0.5, ${COLUMNS}.0) - 0.5, floor((vKind + 0.5) / ${COLUMNS}.0));
  return (sheet + (cell + uv) / ${VIEWS}.0) / vec2(${COLUMNS}.0, ${ROWS}.0);
}
`;

const CARD_FRAGMENT = `${FRAGMENT_HEAD}${ATLAS}${TREE_LIGHT}
in vec3 vRel;
in float vUp;
flat in vec4 vLook;
flat in float vFar;
flat in vec3 vToEye;
void main() {
  if (vFar < 1.0 && hash1(gl_FragCoord.xy) >= vFar) discard;
  vec4 s = textureLod(tShades, atlas(vUv0, vCell0), vLod) * vShare.x;
  if (vShare.x < 1.0) s += textureLod(tShades, atlas(vUv1, vCell1), vLod) * vShare.y + textureLod(tShades, atlas(vUv2, vCell2), vLod) * vShare.z;
  // Small pictures have soft leaves; without help a distant tree would thin out.
  float alpha = s.a * (1.0 + vLod * 0.22);
  if (alpha < 0.36) discard;
  vec4 m = textureLod(tNormals, atlas(vUv0, vCell0), vLod) * vShare.x;
  if (vShare.x < 1.0) m += textureLod(tNormals, atlas(vUv1, vCell1), vLod) * vShare.y + textureLod(tNormals, atlas(vUv2, vCell2), vLod) * vShare.z;
  vec3 n = m.rgb / m.a * 2.0 - 1.0;
  s.rgb /= s.a;
  float a = vLook.w * 6.283;
  n.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * n.xz;
  vec3 rel = vRel + vToEye * (s.b * 2.0 - 1.0);
  outColor = vec4(litTree(rel, normalize(n), vUp, s.r, s.g, vLook, vKind), clamp((alpha - 0.36) * 3.0 + 0.4, 0.0, 1.0));
}`;

const CARD_SHADOW = `precision highp float;
precision highp sampler2D;
out vec4 outColor;
${ATLAS}
void main() {
  if (textureLod(tShades, atlas(vUv0, vCell0), min(vLod, 2.0)).a < 0.42) discard;
  outColor = vec4(1.0);
}`;

const MODEL_VERTEX = `precision highp float;
precision highp sampler2D;
in vec2 leaf;
in vec2 extra;
${PLACE}
out vec3 vRel;
out vec3 vNormal;
out vec2 vLeaf;
out vec2 vExtra;
out float vUp;
flat out vec4 vLook;
flat out float vKind;
flat out float vFar;
void main() {
  vec3 root = place.xyz + vec3(uTile.x, -uEye.y, uTile.y);
  float keep = keepOf(root);
  vFar = smoothstep(uNear * 0.82, uNear, length(root));
  if (keep < 0.02 || vFar >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  mat2 turn = turnOf();
  vec3 p = position;
  p.xz = turn * p.xz * girthOf() + windAt(root) * p.y * p.y;
  // Single sprays tremble.
  p += (1.0 - extra.y) * 0.0016 * sin(uTime * vec3(3.1, 3.7, 2.9) + position.yzx * 60.0 + look.w * 20.0);
  vRel = bend(root + p * place.w * keep);
  vNormal = normal;
  vNormal.xz = turn * normal.xz;
  vLeaf = leaf;
  vExtra = extra;
  vUp = position.y;
  vLook = look;
  vKind = kind;
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

/** Alpha of a leaf card; copies of the picture for a distance are blurred, so they get a push. */
const LEAF = /* glsl */`
uniform sampler2D tLeaves;
vec4 leafAt(vec2 uv) {
  vec4 l = texture(tLeaves, uv);
  vec2 q = uv * vec2(textureSize(tLeaves, 0));
  float lod = max(0.0, 0.5 * log2(max(dot(dFdx(q), dFdx(q)), dot(dFdy(q), dFdy(q)))));
  l.a *= 1.0 + lod * 0.2;
  return l;
}
/** Every leaf catches the light a little differently. */
vec3 turnLeaf(vec3 n, vec4 l, float wood) {
  vec2 t = (l.gb - 0.5) * (1.0 - wood * 0.7) * 1.5;
  return normalize(normalize(n) + vec3(t.x, (t.x + t.y) * 0.3, t.y));
}
`;

const MODEL_FRAGMENT = `${FRAGMENT_HEAD}${LEAF}${TREE_LIGHT}
in vec3 vRel;
in vec3 vNormal;
in vec2 vLeaf;
in vec2 vExtra;
in float vUp;
flat in vec4 vLook;
flat in float vKind;
flat in float vFar;
void main() {
  if (vFar > 0.0 && hash1(gl_FragCoord.xy) < vFar) discard;
  vec4 l = leafAt(vLeaf);
  if (l.a < 0.4) discard;
  outColor = vec4(litTree(vRel, turnLeaf(vNormal, l, vExtra.y), vUp, l.r * vExtra.x, vExtra.y, vLook, vKind), clamp((l.a - 0.4) * 3.0 + 0.4, 0.0, 1.0));
}`;

/**
 * Takes the pictures: normal, brightness, wood and depth, all multiplied by coverage so that they can be blurred.
 * Every instance of a model goes straight to its own place in the atlas, so one pass is enough for all of them.
 */
const PHOTO_VERTEX = `precision highp float;
in vec2 leaf;
in vec2 extra;
in vec3 cell; // direction (two numbers) and kind
${OCTAHEDRON}
out vec3 vNormal;
out vec2 vLeaf;
out vec2 vExtra;
out float vDepth;
void main() {
  vNormal = normal;
  vLeaf = leaf;
  vExtra = extra;
  vec3 d = viewOf(cell.xy);
  vec3 r = rightOf(d);
  vec3 q = (position - vec3(0, 0.5, 0)) / BALL;
  vDepth = dot(q, d);
  vec2 sheet = vec2(mod(cell.z + 0.5, ${COLUMNS}.0) - 0.5, floor((cell.z + 0.5) / ${COLUMNS}.0));
  vec2 uv = (sheet + (cell.xy + vec2(dot(q, r), dot(q, cross(d, r))) * 0.5 + 0.5) / VIEWS) / vec2(${COLUMNS}.0, ${ROWS}.0);
  gl_Position = vec4(uv * 2.0 - 1.0, -vDepth * 0.9, 1.0);
}`;
const PHOTO_FRAGMENT = `precision highp float;
precision highp sampler2D;
layout(location = 0) out vec4 outNormal;
layout(location = 1) out vec4 outShade;
in vec3 vNormal;
in vec2 vLeaf;
in vec2 vExtra;
in float vDepth;
${LEAF}
void main() {
  vec4 l = leafAt(vLeaf);
  if (l.a < 0.45) discard;
  outNormal = vec4(turnLeaf(vNormal, l, vExtra.y) * 0.5 + 0.5, 1.0);
  outShade = vec4(l.r * vExtra.x, vExtra.y, vDepth * 0.5 + 0.5, 1.0);
}`;

/** Models, their pictures and everything needed to draw a wood. One for the whole page. */
export class Trees {
  constructor(renderer, shared) {
    this.renderer = renderer;
    this.shared = shared;
    this.models = growPlants();
    this.leaves = leafTexture();
    this.card = new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2);
    this.flat = new THREE.BufferAttribute(new Float32Array(12), 3);
    this.cardIndex = new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1);
    Object.assign(shared, { tNormals: { value: null }, tShades: { value: null }, tLeaves: { value: this.leaves }, uNear: { value: 0 }, uPixels: { value: 1000 }, uFrame: { value: 128 } });
    this.clock = 0;
    this.radius = 0;
  }

  /** `leaves`: { frame: pixels of one picture, near: metres, most: number of trees drawn as models, blend }. */
  setQuality(leaves) {
    if (this.quality?.frame !== leaves.frame) this.photograph(leaves.frame);
    if (this.quality?.most !== leaves.most) this.makeNear(leaves.most);
    this.quality = leaves;
    this.radius = Math.min(this.radius || leaves.near, leaves.near);
  }

  photograph(frame) {
    const { renderer } = this;
    this.atlas?.dispose();
    const side = frame * VIEWS;
    const target = new THREE.WebGLRenderTarget(side * COLUMNS, side * ROWS, { count: 2, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PHOTO_VERTEX, fragmentShader: PHOTO_FRAGMENT, uniforms: { tLeaves: { value: this.leaves } }, side: THREE.DoubleSide });
    const scene = new THREE.Scene();
    this.models.forEach((model, n) => {
      const g = new THREE.InstancedBufferGeometry();
      for (const name of ['position', 'normal', 'leaf', 'extra']) g.setAttribute(name, model.attributes[name]);
      g.setIndex(model.index);
      g.setAttribute('cell', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: VIEWS * VIEWS }, (_, k) => [k % VIEWS, Math.floor(k / VIEWS), n]).flat()), 3));
      const mesh = new THREE.Mesh(g, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
    });
    const colour = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, new THREE.Camera());
    scene.children.forEach((m) => m.geometry.dispose());
    renderer.setRenderTarget(null);
    renderer.setClearColor(colour, alpha);
    material.dispose();
    this.atlas = target;
    this.shared.tNormals.value = target.textures[0];
    this.shared.tShades.value = target.textures[1];
    this.shared.uFrame.value = frame;
  }

  makeNear(most) {
    this.near?.forEach((m) => { m.geometry.dispose(); m.material.dispose(); });
    const uniforms = { ...this.shared, uTile: { value: new THREE.Vector4() }, uGrow: { value: 1 }, uTreeRange: { value: 1e5 } };
    this.nearTile = uniforms.uTile.value;
    this.near = this.models.map((model) => {
      const g = new THREE.InstancedBufferGeometry();
      for (const name of ['position', 'normal', 'leaf', 'extra']) g.setAttribute(name, model.attributes[name]);
      g.setIndex(model.index);
      for (const [name, size, type] of [['place', 4, Float32Array], ['look', 4, Uint8Array], ['kind', 1, Float32Array]]) g.setAttribute(name, new THREE.InstancedBufferAttribute(new type(most * size), size, name === 'look').setUsage(THREE.DynamicDrawUsage));
      g.instanceCount = 0;
      const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: MODEL_VERTEX, fragmentShader: MODEL_FRAGMENT, uniforms, side: THREE.DoubleSide, alphaToCoverage: true }));
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      return mesh;
    });
    this.clock = 0;
  }

  /** The trees of a tile as cards. */
  cards(trees, tileUniforms, range) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', this.flat);
    g.setAttribute('corner', this.card);
    g.setIndex(this.cardIndex);
    g.setAttribute('place', new THREE.InstancedBufferAttribute(trees.place, 4));
    g.setAttribute('look', new THREE.InstancedBufferAttribute(trees.look, 4, true));
    g.setAttribute('kind', new THREE.InstancedBufferAttribute(trees.kind, 1));
    const uniforms = { ...this.shared, ...tileUniforms, uTreeRange: range };
    const defines = this.quality.blend ? {} : { ONE: 1 };
    const make = (fragmentShader, extra) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: CARD_VERTEX, fragmentShader, uniforms, defines: extra, side: THREE.DoubleSide });
    const material = make(CARD_FRAGMENT, defines);
    material.alphaToCoverage = true;
    return { geometry: g, material, depth: make(CARD_SHADOW, { ONE: 1, DEPTH: 1 }) };
  }

  /** Chooses the trees close to the eye and adds their models to the scene. */
  update(scene, tiles, eye, camera, share) {
    this.nearTile.set(-eye.x, -eye.z, 1, 1);
    if (this.clock-- <= 0) {
      this.clock = EVERY - 1;
      this.choose(tiles, eye, camera, share);
    }
    for (const mesh of this.near) if (mesh.geometry.instanceCount) scene.add(mesh);
  }

  choose(tiles, eye, camera, share) {
    const { near, most } = this.quality;
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    // Half the angle between opposite corners of the picture, and a little more for turning.
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const edge = Math.cos(Math.min(1.5, Math.atan(tan * Math.hypot(1, camera.aspect)) + 0.14));
    const found = [];
    const reach = Math.min(near, this.radius + 8);
    for (const { tile, box } of tiles) {
      const { trees } = tile;
      if (!trees || tile.grow < 0.02) continue;
      const [ox, oz] = [box.x0 - eye.x, box.z0 - eye.z];
      if (Math.hypot(Math.max(ox, 0, -ox - box.size), Math.max(oz, 0, -oz - box.size)) > reach) continue;
      const count = Math.round(trees.kind.length * share);
      const { place } = trees;
      for (let i = 0; i < count; i++) {
        const x = place[i * 4] + ox;
        const z = place[i * 4 + 2] + oz;
        if (x > reach || x < -reach || z > reach || z < -reach) continue;
        const size = place[i * 4 + 3];
        const y = place[i * 4 + 1] - eye.y;
        const d = Math.hypot(x, y, z);
        if (d > reach || (d > size * 2 && (x * ahead.x + (y + size / 2) * ahead.y + z * ahead.z) / d < edge)) continue;
        found.push({ d, tile, box, i });
      }
    }
    // Too many: the models end closer to the eye. Growing back is slow, so the border does not jump.
    if (found.length > most) {
      found.sort((a, b) => a.d - b.d);
      this.radius = Math.max(20, found[most].d);
      found.length = most;
    } else this.radius = Math.min(near, this.radius + (found.length < most * 0.9 ? 3 : 0));
    this.shared.uNear.value = this.radius;
    const used = this.near.map(() => 0);
    for (const { tile, box, i } of found) {
      const { place, look, kind } = tile.trees;
      const k = kind[i];
      const { attributes } = this.near[k].geometry;
      const at = used[k]++;
      attributes.place.array.set([place[i * 4] + box.x0, place[i * 4 + 1], place[i * 4 + 2] + box.z0, place[i * 4 + 3] * tile.grow], at * 4);
      attributes.look.array.set(look.subarray(i * 4, i * 4 + 4), at * 4);
      attributes.kind.array[at] = k;
    }
    this.near.forEach((mesh, k) => {
      mesh.geometry.instanceCount = used[k];
      for (const [name, size] of [['place', 4], ['look', 4], ['kind', 1]]) {
        const a = mesh.geometry.attributes[name];
        a.clearUpdateRanges();
        if (used[k]) { a.addUpdateRange(0, used[k] * size); a.needsUpdate = true; }
      }
    });
  }
}
