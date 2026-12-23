// City centres with photographed walls. Sheets near the camera are fine, others have fewer triangles and small pictures.
import * as THREE from 'three';
import { unpackMesh } from '../tiles/facades.js';
import { fetchRetry } from '../tiles/net.js';
import { Frame } from '../core/geo.js';
import { ATMOSPHERE, LIGHT, TERRAIN_MAPS, NOISE, CURVE, SHADE } from './glsl.js';
import CITIES from '../data/facades.json';

const MASK = 256; // pixels of the map that says where the models lie
const RANGE = 4500;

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
void main() {
  vec3 n = normalize(vNormal);
  vec3 world = unbend(vRel) + uEye;
  vec3 c = texture(tPhoto, vUv).rgb;
  float gray = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(gray), c, 1.08) * uTint * 1.15;
  float cover = uSnow * smoothstep(0.55, 0.8, n.y + (noise2(world.xz * 0.5) - 0.5) * 0.25);
  c = mix(c, vec3(0.84, 0.88, 0.94), cover);
  vec3 sun = sunOn(vRel + n * 0.8, world + n * 0.8);
  // The photo already holds the shade of eaves and yards, so the light added here is softer than elsewhere.
  vec3 light = sun * (0.18 + 0.82 * max(0.0, dot(n, uSun))) + mix(vec3(dot(ambient(n), vec3(0.2126, 0.7152, 0.0722))), ambient(n), 0.4) * 1.25;
  outColor = vec4(c * light / PI, 1.0);
}`;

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
      i, parts, root, state: 'none', sharp: false, meshes: [], scale, at, tint: city.tint ?? [1, 1, 1],
      low: [box[0] * scale + at.x, box[1], box[2] * scale + at.z], size: [box[3] * scale, box[4], box[5] * scale],
    }));
    const [x0, z0] = [Math.min(...this.sheets.map((s) => s.low[0])) - 10, Math.min(...this.sheets.map((s) => s.low[2])) - 10];
    const side = Math.max(...this.sheets.map((s) => Math.max(s.low[0] + s.size[0] - x0, s.low[2] + s.size[2] - z0))) + 10;
    this.area = { x0, z0, side };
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
    for (const m of meshes) { this.scene.remove(m); m.geometry.dispose(); m.material.uniforms.tPhoto.value?.dispose(); m.material.dispose(); m.userData.depth.dispose(); }
  }

  drop(s) {
    this.discard(s.meshes);
    s.meshes = [];
    s.state = 'none';
  }

  async picture(s, k, letter) {
    const blob = await (await fetchRetry(new URL(`${s.i}-${k}${letter}.webp`, s.root))).blob();
    const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const t = new THREE.Texture(image);
    Object.assign(t, { flipY: false, colorSpace: THREE.SRGBColorSpace, anisotropy: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, needsUpdate: true });
    t.onUpdate = () => image.close?.();
    return t;
  }

  /** Downloads one level of a sheet, 'a' fine or 'b' light; null when the flight has moved elsewhere meanwhile. */
  async build(s, letter) {
    const mine = this.turn;
    const res = await fetchRetry(new URL(`${s.i}${letter}.bin`, s.root));
    let data = await res.arrayBuffer();
    if (new Uint8Array(data, 0, 1)[0] === 0x1f) data = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const [{ box, parts }, ...pictures] = await Promise.all([unpackMesh(data), ...Array.from({ length: s.parts }, (_, k) => this.picture(s, k, letter))]);
    if (mine !== this.turn) { pictures.forEach((t) => t.dispose()); return null; }
    const { scale } = s;
    const own = {
      uLow: { value: new THREE.Vector3(box[0] * scale + s.at.x, box[1], box[2] * scale + s.at.z) },
      uSize: { value: new THREE.Vector3(box[3] * scale, box[4], box[5] * scale) },
      uShift: { value: new THREE.Vector3() },
      uTint: { value: new THREE.Vector3(...s.tint) },
    };
    return parts.map((part, k) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(part.position, 3, true));
      g.setAttribute('normal', new THREE.BufferAttribute(smoothNormals(part.position, part.index, box.slice(3)), 3, true));
      g.setAttribute('corner', new THREE.BufferAttribute(part.uv, 2, true));
      g.setIndex(new THREE.BufferAttribute(part.index, 1));
      const uniforms = { ...this.shared, ...own, tPhoto: { value: pictures[k] } };
      const make = (fragmentShader) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader, uniforms, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(g, make(FRAGMENT));
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.userData = { depth: make('precision highp float;\nout vec4 outColor;\nvoid main() { outColor = vec4(1.0); }'), material: mesh.material };
      return mesh;
    });
  }

  async load(s) {
    const mine = this.turn;
    s.state = 'loading';
    try {
      const meshes = await this.build(s, 'b');
      if (!meshes) return;
      s.meshes = meshes;
      s.state = 'ready';
      this.stamp(s);
    } catch {
      if (mine === this.turn) s.state = 'failed';
    }
  }

  async swap(s, sharp) {
    s.sharp = sharp;
    s.busy = true;
    try {
      const meshes = await this.build(s, sharp ? 'a' : 'b');
      if (!meshes) return;
      this.discard(s.meshes);
      s.meshes = meshes;
    } catch { s.sharp = !sharp; } finally { s.busy = false; }
  }

  /** Marks the ground under a finished sheet, so that guessed houses and trees make room for it. */
  stamp(s) {
    const { x0, z0, side } = this.area;
    const px = (v, o) => ((v - o) / side) * MASK;
    const [a, b] = [Math.ceil(px(s.low[0] + 0.5, x0)), Math.floor(px(s.low[0] + s.size[0] - 0.5, x0))];
    const [c, d] = [Math.ceil(px(s.low[2] + 0.5, z0)), Math.floor(px(s.low[2] + s.size[2] - 0.5, z0))];
    for (let j = c; j < d; j++) this.data.fill(255, j * MASK + a, j * MASK + b);
    this.mask.needsUpdate = true;
  }

  /** Adds the sheets to the scene; `sharp` is how many may be fine. Returns them as casters of shadows. */
  update(eye, isVisible, sharp) {
    const casters = [];
    const order = [];
    for (const s of this.sheets) {
      const dx = Math.max(s.low[0] - eye.x, 0, eye.x - s.low[0] - s.size[0]);
      const dz = Math.max(s.low[2] - eye.z, 0, eye.z - s.low[2] - s.size[2]);
      s.distance = Math.hypot(dx, dz);
      s.visible = isVisible({ x0: s.low[0], z0: s.low[2], size: Math.max(s.size[0], s.size[2]) }, s.low[1], s.low[1] + s.size[1]);
      order.push(s);
    }
    order.sort((a, b) => a.distance - b.distance);
    let loading = order.filter((s) => s.state === 'loading').length;
    let left = sharp;
    let busy = order.some((s) => s.busy);
    for (const s of order) {
      if (s.state === 'none' && loading < 3 && s.distance < RANGE) { this.load(s); loading++; }
      if (s.state !== 'ready') continue;
      const want = left > 0 && s.distance < 450;
      if (want) left--;
      if (want !== s.sharp && !busy) { busy = true; this.swap(s, want); }
      for (const mesh of s.meshes) {
        mesh.material.uniforms.uShift.value.set(-eye.x, -eye.y, -eye.z);
        if (s.visible) this.scene.add(mesh);
        casters.push({ mesh, box: { x0: s.low[0], z0: s.low[2], size: Math.max(s.size[0], s.size[2]) } });
      }
    }
    return casters;
  }
}
