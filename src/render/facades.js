// City centres with photographed walls. Sheets near the camera are fine, others have fewer triangles and small pictures.
// Levels: b light, a fine, c the shape of a with the sharpest pictures. Shadows are cast by a rough shape of their own.
import * as THREE from 'three';
import { chooseLevels, covered, unpackMesh } from '../tiles/facades.js';
import { fetchRetry } from '../tiles/net.js';
import { Frame } from '../core/geo.js';
import { ATMOSPHERE, LIGHT, TERRAIN_MAPS, NOISE, CURVE, SHADE } from './glsl.js';
import CITIES from '../data/facades.json';

const MASK = 1024; // pixels of the map that says where the models lie
const RANGE = 4500;
const LOADS = 4; // sheets downloaded at once
const SWAPS = 2; // sheets changing their level at once

const VERTEX = /* glsl */`
in vec2 corner;
uniform vec3 uLow;
uniform vec3 uSize;
uniform vec3 uShift;
out vec2 vUv;
out vec3 vRel;
out vec3 vNormal;
${CURVE}
void main() {
  vUv = corner;
  vNormal = normal;
  vRel = bend(uLow + position * uSize + uShift);
  gl_Position = projectionMatrix * viewMatrix * vec4(vRel, 1.0);
}`;

const FRAGMENT = `precision highp float;
precision highp sampler2D;
out vec4 outColor;
in vec2 vUv;
in vec3 vRel;
in vec3 vNormal;
${ATMOSPHERE}${LIGHT}${TERRAIN_MAPS}${NOISE}${CURVE}${SHADE}
uniform sampler2D tPhoto;
uniform vec3 uTint;
/** Catmull-Rom from nine reads: plain filtering turns slanting lines of an enlarged photo into twisted ropes. */
vec3 enlarged(vec2 uv, vec2 size) {
  vec2 p = uv * size;
  vec2 mid = floor(p - 0.5) + 0.5;
  vec2 f = p - mid;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w = w1 + w2;
  vec2 a = (mid - 1.0) / size;
  vec2 b = (mid + w2 / w) / size;
  vec2 c = (mid + 2.0) / size;
  vec3 sum = textureLod(tPhoto, a, 0.0).rgb * w0.x * w0.y + textureLod(tPhoto, vec2(b.x, a.y), 0.0).rgb * w.x * w0.y + textureLod(tPhoto, vec2(c.x, a.y), 0.0).rgb * w3.x * w0.y;
  sum += textureLod(tPhoto, vec2(a.x, b.y), 0.0).rgb * w0.x * w.y + textureLod(tPhoto, b, 0.0).rgb * w.x * w.y + textureLod(tPhoto, vec2(c.x, b.y), 0.0).rgb * w3.x * w.y;
  sum += textureLod(tPhoto, vec2(a.x, c.y), 0.0).rgb * w0.x * w3.y + textureLod(tPhoto, vec2(b.x, c.y), 0.0).rgb * w.x * w3.y + textureLod(tPhoto, c, 0.0).rgb * w3.x * w3.y;
  return max(sum, 0.0);
}
void main() {
  vec3 n = normalize(vNormal);
  vec3 world = unbend(vRel) + uEye;
  // Smoothed normals make corners of houses look like pillows: across a sharp edge the face itself counts.
  if (!gl_FrontFacing) n = -n;
  float away = length(vRel);
  if (away < 500.0) {
    vec3 g = cross(dFdx(vRel), dFdy(vRel));
    if (dot(g, g) > 0.0) {
      g = normalize(g);
      if (dot(g, n) < 0.0) g = -g;
      n = normalize(mix(n, g, (1.0 - smoothstep(0.75, 0.95, dot(g, n))) * (1.0 - smoothstep(300.0, 500.0, away))));
    }
  }
  vec3 c = texture(tPhoto, vUv).rgb;
  // Closer than the photo is sharp: a smoother enlargement, and edges brought out while there still are any.
  vec2 size = vec2(textureSize(tPhoto, 0));
  float step1 = max(length(dFdx(vUv) * size), length(dFdy(vUv) * size));
  if (step1 < 1.2) {
    c = mix(enlarged(vUv, size), c, smoothstep(0.6, 0.9, step1));
    float force = (1.0 - smoothstep(0.6, 1.2, step1)) * mix(0.3, 0.7, smoothstep(0.1, 0.5, step1));
    c = max(c * 0.5, c + clamp((c - textureLod(tPhoto, vUv, 1.6).rgb) * force, -0.1, 0.1));
  }
  float gray = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(gray), c, 1.08) * uTint * 1.15;
  float cover = uSnow * smoothstep(0.55, 0.8, n.y + (noise2(world.xz * 0.5) - 0.5) * 0.25);
  c = mix(c, vec3(0.84, 0.88, 0.94), cover);
  vec3 sun = sunOn(vRel + n * 0.8, world + n * 0.8);
  // A back is seen only through a hole in a wall: without shadows it is a pale patch instead of a black one.
  if (!gl_FrontFacing) sun = sunlight(world.y * 1e-3) * 0.6;
  // The photo already holds the shade of eaves and yards, so the light added here is softer than elsewhere.
  vec3 light = sun * (0.26 + 0.74 * max(0.0, dot(n, uSun))) + mix(vec3(dot(ambient(n), vec3(0.2126, 0.7152, 0.0722))), ambient(n), 0.4) * 1.25;
  outColor = vec4(c * light / PI, 1.0);
}`;

const DEPTH = 'precision highp float;\nout vec4 outColor;\nvoid main() { outColor = vec4(1.0); }';
const SHADOW_VERTEX = `uniform vec3 uLow;\nuniform vec3 uSize;\nuniform vec3 uShift;\n${CURVE}
void main() { gl_Position = projectionMatrix * viewMatrix * vec4(bend(uLow + position * uSize + uShift), 1.0); }`;

/** Normals smoothed over vertices that share a place: seams of the picture must not show in the light. */
export function smoothNormals(position, index, size) {
  const groups = new Map();
  const id = new Uint32Array(position.length / 3);
  for (let i = 0; i < id.length; i++) {
    const key = position[i * 3] * 4294967296 + position[i * 3 + 1] * 65536 + position[i * 3 + 2];
    let g = groups.get(key);
    if (g === undefined) { g = groups.size; groups.set(key, g); }
    id[i] = g;
  }
  const sum = new Float32Array(groups.size * 3);
  const at = (i, k) => position[i * 3 + k] * size[k];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
    const [ux, uy, uz] = [at(b, 0) - at(a, 0), at(b, 1) - at(a, 1), at(b, 2) - at(a, 2)];
    const [vx, vy, vz] = [at(c, 0) - at(a, 0), at(c, 1) - at(a, 1), at(c, 2) - at(a, 2)];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) sum[id[i] * 3 + k] += n[k];
  }
  const out = new Int8Array(position.length);
  for (let i = 0; i < id.length; i++) {
    const [x, y, z] = [sum[id[i] * 3], sum[id[i] * 3 + 1], sum[id[i] * 3 + 2]];
    const l = Math.hypot(x, y, z) || 1;
    out.set([(x / l) * 127, (y / l) * 127, (z / l) * 127], i * 3);
  }
  return out;
}

export class Facades {
  constructor({ renderer, shared, scene, base = document.baseURI }) {
    Object.assign(this, { renderer, shared, scene, base });
    this.sheets = [];
    this.turn = 0;
    this.anisotropy = Math.min(16, renderer.capabilities?.getMaxAnisotropy() ?? 4);
    this.data = new Uint8Array(MASK * MASK);
    this.mask = new THREE.DataTexture(this.data, MASK, MASK, THREE.RedFormat);
    this.mask.needsUpdate = true;
    shared.tModels = { value: this.mask };
    shared.uModels = { value: new THREE.Vector4(0, 0, 0, 0) }; // x0, z0, 1 / size; size 0 = none here
  }

  /** Looks for a photographed centre near a new flight. */
  async open(frame) {
    this.close();
    const mine = this.turn;
    const city = CITIES.find((c) => { const p = frame.toLocal(c.lon, c.lat); return Math.hypot(p.x, p.z) < RANGE; });
    if (!city) return;
    const root = new URL(`sciany/${city.id}/`, this.base);
    let list;
    try { list = await (await fetchRetry(new URL('spis.json', root))).json(); } catch { return; }
    if (mine !== this.turn) return;
    const at = frame.toLocal(list.lon, list.lat);
    const scale = frame.scale / new Frame(list.lon, list.lat).scale;
    this.sheets = list.sheets.map(({ box, parts }, i) => ({
      i, parts, root, state: 'none', level: 'none', meshes: [], shadows: [], scale, at, tint: city.tint ?? [1, 1, 1],
      low: [box[0] * scale + at.x, box[1], box[2] * scale + at.z], size: [box[3] * scale, box[4], box[5] * scale],
    }));
    const [x0, z0] = [Math.min(...this.sheets.map((s) => s.low[0])) - 10, Math.min(...this.sheets.map((s) => s.low[2])) - 10];
    const side = Math.max(...this.sheets.map((s) => Math.max(s.low[0] + s.size[0] - x0, s.low[2] + s.size[2] - z0))) + 10;
    this.area = { x0, z0, side };
    this.detail = !!list.detail;
    this.ownShadows = !!list.shadows;
    this.shared.uModels.value.set(x0, z0, 1 / side, 1);
  }

  close() {
    this.turn++;
    for (const s of this.sheets) this.drop(s);
    this.sheets = [];
    this.data.fill(0);
    this.mask.needsUpdate = true;
    this.shared.uModels.value.set(0, 0, 0, 0);
  }

  discard(meshes) {
    for (const m of meshes) { this.scene.remove(m); m.geometry.dispose(); m.material.uniforms.tPhoto?.value.dispose(); m.material.dispose(); m.userData.depth.dispose(); }
  }

  drop(s) {
    this.discard([...s.meshes, ...s.shadows]);
    s.meshes = [];
    s.shadows = [];
    s.state = 'none';
  }

  async picture(s, k, letter) {
    const blob = await (await fetchRetry(new URL(`${s.i}-${k}${letter}.webp`, s.root))).blob();
    const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const t = new THREE.Texture(image);
    Object.assign(t, { flipY: false, colorSpace: THREE.SRGBColorSpace, anisotropy: letter === 'b' ? 4 : this.anisotropy, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, needsUpdate: true });
    t.onUpdate = () => image.close?.();
    return t;
  }

  async geometry(s, letter) {
    const res = await fetchRetry(new URL(`${s.i}${letter}.bin`, s.root));
    let data = await res.arrayBuffer();
    if (new Uint8Array(data, 0, 1)[0] === 0x1f) data = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    return unpackMesh(data);
  }

  /** Downloads one level of a sheet; null when the flight has moved elsewhere meanwhile. */
  async build(s, level) {
    const mine = this.turn;
    // Settled, not all: when one file fails, the pictures that did come must be freed.
    const [mesh, ...results] = await Promise.allSettled([this.geometry(s, level === 'c' ? 'a' : level), ...Array.from({ length: s.parts }, (_, k) => this.picture(s, k, level))]);
    const pictures = results.map((r) => r.value);
    const failed = [mesh, ...results].find((r) => r.status === 'rejected');
    if (mine !== this.turn || failed) { pictures.forEach((t) => t?.dispose()); if (failed) throw failed.reason; return null; }
    const { box, parts } = mesh.value;
    const own = this.own(s, box);
    return parts.map((part, k) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(part.position, 3, true));
      g.setAttribute('normal', new THREE.BufferAttribute(smoothNormals(part.position, part.index, box.slice(3)), 3, true));
      g.setAttribute('corner', new THREE.BufferAttribute(part.uv, 2, true));
      g.setIndex(new THREE.BufferAttribute(part.index, 1));
      return this.mesh(g, { ...this.shared, ...own, uTint: { value: new THREE.Vector3(...s.tint) }, tPhoto: { value: pictures[k] } }, VERTEX, FRAGMENT);
    });
  }

  own(s, box) {
    return {
      uLow: { value: new THREE.Vector3(box[0] * s.scale + s.at.x, box[1], box[2] * s.scale + s.at.z) },
      uSize: { value: new THREE.Vector3(box[3] * s.scale, box[4], box[5] * s.scale) },
      uShift: { value: new THREE.Vector3() },
    };
  }

  mesh(geometry, uniforms, vertexShader, fragmentShader) {
    const make = (code) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader: code, uniforms, side: THREE.DoubleSide });
    const depth = make(DEPTH);
    const mesh = new THREE.Mesh(geometry, fragmentShader === DEPTH ? depth : make(fragmentShader));
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.userData = { depth, material: mesh.material };
    return mesh;
  }

  async shadow(s) {
    const mine = this.turn;
    const { box, parts } = await this.geometry(s, 's');
    if (mine !== this.turn) return;
    s.shadows = parts.map((part) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(part.position, 3, true));
      g.setIndex(new THREE.BufferAttribute(part.index, 1));
      return this.mesh(g, this.own(s, box), SHADOW_VERTEX, DEPTH);
    });
  }

  async load(s, level) {
    const mine = this.turn;
    s.state = 'loading';
    try {
      // Without its own shape the shadow is cast by what is drawn.
      const [meshes] = await Promise.all([this.build(s, level), this.ownShadows ? this.shadow(s).catch(() => {}) : null]);
      if (!meshes) return;
      s.meshes = meshes;
      s.level = level;
      s.state = 'ready';
      this.stamp(s);
    } catch {
      if (mine === this.turn) s.state = 'failed';
    }
  }

  async swap(s, level) {
    s.busy = true;
    try {
      const meshes = await this.build(s, level);
      if (!meshes) return;
      this.discard(s.meshes);
      s.meshes = meshes;
      s.level = level;
      s.wait = 0;
    } catch { s.wait = performance.now() + 5000; } finally { s.busy = false; }
  }

  /** Marks the ground under a finished sheet, so that guessed houses and trees make room for it. */
  stamp(s) {
    const [a, b, c, d] = covered(s.low, s.size, this.area, MASK);
    for (let j = c; j < d; j++) this.data.fill(255, j * MASK + a, j * MASK + b);
    this.mask.needsUpdate = true;
  }

  /** Adds the sheets to the scene; `sharp` is how many may be fine. Returns them as casters of shadows. */
  update(eye, isVisible, sharp) {
    const casters = [];
    for (const s of this.sheets) {
      const dx = Math.max(s.low[0] - eye.x, 0, eye.x - s.low[0] - s.size[0]);
      const dz = Math.max(s.low[2] - eye.z, 0, eye.z - s.low[2] - s.size[2]);
      s.distance = Math.hypot(dx, dz);
      s.visible = isVisible({ x0: s.low[0], z0: s.low[2], size: Math.max(s.size[0], s.size[2]) }, s.low[1], s.low[1] + s.size[1]);
    }
    const levels = chooseLevels(this.sheets, sharp, this.detail);
    // What is in view and near comes first.
    const rank = (s) => s.distance + (s.visible ? 0 : 250);
    const order = [...this.sheets].sort((a, b) => rank(a) - rank(b));
    let loading = order.filter((s) => s.state === 'loading').length;
    let swaps = order.filter((s) => s.busy).length;
    for (const s of order) {
      if (s.state === 'none' && loading < LOADS && s.distance < RANGE) { this.load(s, 'b'); loading++; }
      if (s.state !== 'ready') continue;
      const want = levels.get(s);
      if (want !== s.level && !s.busy && swaps < SWAPS && !(s.wait > performance.now())) { this.swap(s, want); swaps++; }
      const box = { x0: s.low[0], z0: s.low[2], size: Math.max(s.size[0], s.size[2]) };
      for (const mesh of [...s.meshes, ...s.shadows]) mesh.material.uniforms.uShift.value.set(-eye.x, -eye.y, -eye.z);
      if (s.visible) for (const mesh of s.meshes) this.scene.add(mesh);
      for (const mesh of s.shadows.length ? s.shadows : s.meshes) casters.push({ mesh, box });
    }
    return casters;
  }
}
