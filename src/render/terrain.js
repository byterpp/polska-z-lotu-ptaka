// The ground under the flight: asks for tiles, keeps them in memory, and turns the chosen ones into meshes.
import * as THREE from 'three';
import { Ranges, affordable, chooseEvicted, selectTiles, nodeKey, parentOf } from '../core/quadtree.js';
import { coarsest } from '../core/relief.js';
import { groundGeometry, groundMaterial, waterMaterial, buildingMaterial, buildingShadow } from './surface.js';
import { detailTexture } from './detail.js';
import { Trees } from './trees.js';

const FADE = 0.7; // seconds
const GRID = 128; // quads along a side of every tile; flat ones and those of lower quality skip some
const STEPS = [1, 2, 4, 8];

function texture(data, width, options) {
  const t = new THREE.DataTexture(data, width, width, options.format ?? THREE.RGBAFormat, options.type ?? THREE.UnsignedByteType);
  t.colorSpace = options.colorSpace ?? THREE.NoColorSpace;
  t.magFilter = options.nearest ? THREE.NearestFilter : THREE.LinearFilter;
  t.minFilter = options.nearest ? THREE.NearestFilter : THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = !options.nearest;
  t.anisotropy = options.nearest ? 1 : options.anisotropy;
  t.needsUpdate = true;
  t.onUpdate = () => { t.image.data = null; }; // the graphics card has its copy now
  return t;
}

/** Lets go of numbers that only the graphics card needs. */
function release() { this.array = null; }

/** The part of the ground grid that touches water. `wet` marks squares of the tile, 1 = some water. */
export function wetGeometry(ground, wet) {
  const side = Math.sqrt(wet.length);
  const { array: position } = ground.attributes.position;
  const { array: index } = ground.index;
  const out = [];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    if (position[a + 2] + position[b + 2] + position[c + 2] > 0) continue; // the skirt
    // Squares are smaller than or as large as the triangles, so all under the triangle count.
    const [x0, x1] = [Math.min(position[a], position[b], position[c]), Math.max(position[a], position[b], position[c])];
    const [y0, y1] = [Math.min(position[a + 1], position[b + 1], position[c + 1]), Math.max(position[a + 1], position[b + 1], position[c + 1])];
    const cell = (v) => Math.min(side - 1, Math.max(0, Math.floor(v / GRID * side)));
    let any = false;
    for (let j = cell(y0 - 0.5); j <= cell(y1 + 0.5) && !any; j++) for (let i = cell(x0 - 0.5); i <= cell(x1 + 0.5); i++) if (wet[j * side + i]) { any = true; break; }
    if (any) out.push(index[t], index[t + 1], index[t + 2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', ground.attributes.position);
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(out), 1));
  return g;
}

/** Distance from the eye to a tile over the ground, metres. */
const farness = (box, eye) => Math.hypot(Math.max(0, box.x0 - eye.x, eye.x - box.x0 - box.size), Math.max(0, box.z0 - eye.z, eye.z - box.z0 - box.size));

/** One loaded tile: textures now, meshes when first needed. */
class Tile {
  constructor(node, result, anisotropy) {
    Object.assign(this, node);
    this.low = result.low;
    this.high = result.high;
    this.wet = result.wet;
    this.trees = result.trees;
    this.buildings = result.buildings;
    const n = Math.sqrt(result.heights.length);
    this.textures = {
      height: texture(result.heights, n, { format: THREE.RedFormat, type: THREE.FloatType, nearest: true }),
      surface: texture(result.surface, 512, { anisotropy }),
      albedo: texture(result.albedo, 512, { anisotropy, colorSpace: THREE.SRGBColorSpace }),
    };
    this.step = coarsest(result.heights, n, result.size, STEPS);
    this.fade = 0;
    this.shown = -1;
    this.grow = 0;
    this.lastUsed = 0;
  }

  dispose() {
    Object.values(this.textures).forEach((t) => t.dispose());
    this.ground?.material.dispose();
    this.water?.material.dispose();
    this.water?.geometry.dispose();
    for (const m of this.things ?? []) { m.geometry.dispose(); m.material.dispose(); m.userData.depth?.dispose(); }
  }
}

export class Terrain {
  constructor({ renderer, shared, pool, scene, quality }) {
    this.renderer = renderer;
    this.shared = shared;
    this.pool = pool;
    this.scene = scene;
    this.tiles = new Map();
    this.loading = new Map();
    this.failed = new Map();
    this.ranges = new Ranges();
    this.fresh = [];
    this.frameNumber = 0;
    this.geometries = {};
    this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.trees = new Trees(renderer, shared);
    shared.uTrees = { value: 3000 };
    shared.tDetail = { value: detailTexture() };
    this.setQuality(quality);
  }

  setQuality(quality) {
    if (this.quality?.grid !== quality.grid) {
      this.least = GRID / quality.grid;
      for (const tile of this.tiles.values()) if (tile.ground) tile.ground.geometry = this.geometryFor(tile);
    }
    this.quality = quality;
    this.trees.setQuality(quality.leaves);
    for (const tile of this.tiles.values()) for (const m of tile.things ?? []) if (m.userData.count) m.geometry.instanceCount = Math.round(m.userData.count * quality.trees);
  }

  /** Flat ground needs few triangles; its light comes from the normal map anyway. */
  geometryFor(tile) {
    const step = Math.max(this.least, tile.step);
    return (this.geometries[step] ??= groundGeometry(GRID, step));
  }

  /** Starts over at a new place: forgets tiles and cancels downloads. */
  open(frame) {
    this.frame = frame;
    this.clear();
  }

  clear() {
    for (const { abort } of this.loading.values()) abort.abort(new Error('cancelled'));
    this.loading.clear();
    this.failed.clear();
    for (const tile of [...this.tiles.values(), ...this.fresh]) tile.dispose();
    this.tiles.clear();
    this.fresh = [];
    this.ranges = new Ranges();
    this.scene.clear();
  }

  /** Share of what the current view needs that is already here, 0..1. */
  get progress() {
    const missing = this.missing ?? 1;
    const have = this.drawn?.length ?? 0;
    return have ? have / (have + missing) : 0;
  }

  async load(node) {
    const abort = new AbortController();
    this.loading.set(node.key, { abort });
    try {
      const { z, x, y } = node;
      const result = await this.pool.run({ type: 'node', z, x, y, lon: this.frame.lon, lat: this.frame.lat, grid: GRID, base: document.baseURI }, abort.signal);
      if (!abort.signal.aborted) this.fresh.push(new Tile(node, { ...result, size: this.frame.tileBox(z, x, y).size }, this.anisotropy));
    } catch {
      if (!abort.signal.aborted) this.failed.set(node.key, performance.now() + 8000);
    } finally {
      if (this.loading.get(node.key)?.abort === abort) this.loading.delete(node.key);
    }
  }

  /** Sends one or two tiles a frame to the GPU, so loading never makes the flight stutter. */
  upload() {
    for (const tile of this.fresh.splice(0, this.tiles.size < 12 ? 6 : this.quality.uploads)) {
      Object.values(tile.textures).forEach((t) => this.renderer.initTexture(t));
      this.tiles.set(tile.key, tile);
      this.ranges.set(tile.key, tile.low, tile.high);
    }
  }

  update(camera, eye, dt) {
    this.frameNumber++;
    this.upload();
    const now = performance.now();
    const planes = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const box3 = new THREE.Box3();
    const isVisible = (box, low, high) => {
      box3.min.set(box.x0 - eye.x, low - eye.y - 250, box.z0 - eye.z);
      box3.max.set(box.x0 + box.size - eye.x, high - eye.y + 60, box.z0 + box.size - eye.z);
      return planes.intersectsBox(box3);
    };
    this.isVisible = isVisible;
    const choice = selectTiles({
      frame: this.frame, eye, isVisible,
      pixelsPerRadian: this.quality.height / 2 / Math.tan((camera.fov * Math.PI) / 360),
      tilePixels: this.quality.tilePixels, maxZoom: this.quality.maxZoom,
      isReady: (key) => this.tiles.has(key),
      heights: (n) => this.ranges.of(n),
    });
    const waiting = new Set(this.fresh.map((t) => t.key));
    let kept = waiting.size;
    for (const tile of this.tiles.values()) if (choice.used.has(tile.key) || tile.grow > 0) kept++;
    const want = affordable(choice.want.filter((n) => !waiting.has(n.key)), this.quality.memory, kept, (key) => this.loading.has(key));
    this.missing = want.filter((n) => n.visible && n.priority > this.quality.tilePixels * 0.4).length;
    this.request(want, now);
    this.show(choice.draw, eye, dt);
    this.shared.uPixels.value = this.quality.height / 2 / Math.tan((camera.fov * Math.PI) / 360);
    this.trees.update(this.scene, this.things.filter((t) => t.mesh.userData.count), eye, camera, this.quality.trees);
    this.evict(choice);
  }

  request(want, now) {
    const wanted = new Set(want.map((n) => n.key));
    for (const [key, { abort }] of this.loading) if (!wanted.has(key)) abort.abort(new Error('cancelled'));
    for (const node of want) {
      if (this.loading.size >= this.quality.downloads) break;
      if (this.loading.has(node.key) || (this.failed.get(node.key) ?? 0) > now) continue;
      this.load(node);
    }
  }

  show(draw, eye, dt) {
    const frame = this.frameNumber;
    this.drawn = draw;
    this.scene.clear();
    const growing = new Set();
    for (const node of draw) {
      const tile = this.tiles.get(node.key);
      const parentNode = parentOf(tile);
      const parent = this.tiles.get(nodeKey(parentNode.z, parentNode.x, parentNode.y));
      // Blend from the parent when it was on screen a moment ago.
      if (tile.shown !== frame - 1) tile.fade = parent && parent.shown >= frame - 2 ? 0 : tile.fade || (parent ? 0.001 : 1);
      tile.shown = frame;
      tile.fade = parent ? Math.min(1, tile.fade + dt / FADE) : 1;
      this.placeGround(tile, parent, eye);
      // Buildings and trees exist for zoom 14 to 16; deeper tiles use those of their ancestor.
      let owner = tile;
      while (owner && owner.z > 16) { const p = parentOf(owner); owner = this.tiles.get(nodeKey(p.z, p.x, p.y)); }
      if (owner && owner.z >= 14 && (owner.trees || owner.buildings)) growing.add(owner);
    }
    this.things = [];
    for (const tile of this.tiles.values()) {
      if (!tile.trees && !tile.buildings) continue;
      const on = growing.has(tile);
      tile.grow = Math.min(1, Math.max(0, tile.grow + (on ? dt : -dt) / FADE));
      if (tile.grow > 0) this.placeThings(tile, eye, on);
    }
  }

  uniforms(tile) {
    const inParent = new THREE.Vector3((tile.x & 1) * 0.5, (tile.y & 1) * 0.5, 0.5);
    tile.uniforms ??= {
      uTile: { value: new THREE.Vector4() }, uGrow: { value: 0 }, uFade: { value: 1 }, uInParent: { value: inParent },
      tHeight: { value: tile.textures.height }, tSurface: { value: tile.textures.surface }, tAlbedo: { value: tile.textures.albedo },
      tParentHeight: { value: tile.textures.height }, tParentSurface: { value: tile.textures.surface }, tParentAlbedo: { value: tile.textures.albedo },
    };
    return tile.uniforms;
  }

  placeGround(tile, parent, eye) {
    const u = this.uniforms(tile);
    const box = this.frame.tileBox(tile.z, tile.x, tile.y);
    u.uTile.value.set(box.x0 - eye.x, box.z0 - eye.z, box.size, GRID);
    u.uFade.value = tile.fade * tile.fade * (3 - 2 * tile.fade);
    if (parent && tile.fade < 1) {
      u.tParentHeight.value = parent.textures.height;
      u.tParentSurface.value = parent.textures.surface;
      u.tParentAlbedo.value = parent.textures.albedo;
    } else if (tile.fade >= 1) {
      u.tParentHeight.value = tile.textures.height;
      u.tParentSurface.value = tile.textures.surface;
      u.tParentAlbedo.value = tile.textures.albedo;
    }
    if (!tile.ground) {
      tile.ground = new THREE.Mesh(this.geometryFor(tile), groundMaterial(this.shared, u));
      tile.ground.frustumCulled = false;
      tile.ground.matrixAutoUpdate = false;
    }
    // Near things first, and the ground of a tile after what stands on it: what is hidden costs nothing then.
    tile.ground.renderOrder = farness(box, eye) + 60;
    this.scene.add(tile.ground);
    if (!tile.wet) return;
    if (!tile.water) {
      tile.water = new THREE.Mesh(wetGeometry(tile.ground.geometry, tile.wet), waterMaterial(this.shared, u));
      tile.water.userData.of = tile.ground.geometry;
      tile.water.frustumCulled = false;
      tile.water.matrixAutoUpdate = false;
    }
    if (tile.water.userData.of !== tile.ground.geometry) {
      tile.water.geometry.dispose();
      tile.water.geometry = wetGeometry(tile.ground.geometry, tile.wet);
      tile.water.userData.of = tile.ground.geometry;
    }
    this.scene.add(tile.water);
  }

  makeThings(tile) {
    const u = this.uniforms(tile);
    const range = { value: tile.z === 16 ? 2600 : 4200 };
    tile.things = [];
    const add = (geometry, material, depth, count) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.userData = { depth, count, material };
      tile.things.push(mesh);
    };
    if (tile.buildings) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(tile.buildings.position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(tile.buildings.normal, 3, true));
      g.setAttribute('data', new THREE.BufferAttribute(tile.buildings.data, 4));
      g.setAttribute('color', new THREE.BufferAttribute(tile.buildings.color, 3, true));
      for (const a of Object.values(g.attributes)) a.onUpload(release);
      g.boundingSphere = new THREE.Sphere(); // three.js would measure the numbers released above; only sorting asks for it
      tile.buildings = true;
      add(g, buildingMaterial(this.shared, u), buildingShadow(this.shared, u));
    }
    if (tile.trees) {
      const { geometry, material, depth } = this.trees.cards(tile.trees, u, range);
      const count = tile.trees.kind.length;
      geometry.instanceCount = Math.round(count * this.quality.trees);
      add(geometry, material, depth, count);
    }
  }

  placeThings(tile, eye, on) {
    const u = this.uniforms(tile);
    if (!tile.things) this.makeThings(tile);
    const box = this.frame.tileBox(tile.z, tile.x, tile.y);
    u.uTile.value.set(box.x0 - eye.x, box.z0 - eye.z, box.size, GRID);
    u.uGrow.value = tile.grow;
    for (const mesh of tile.things) {
      if (!mesh.userData.count && !on) continue; // buildings switch at once, trees grow and shrink
      mesh.renderOrder = farness(box, eye) + (mesh.userData.count ? 30 : 0);
      this.scene.add(mesh);
      this.things.push({ mesh, tile, box });
    }
  }

  evict({ used, spare }) {
    for (const key of used) { const t = this.tiles.get(key); if (t) t.lastUsed = this.frameNumber; }
    if (this.tiles.size <= this.quality.memory) return;
    for (const tile of chooseEvicted([...this.tiles.values()], this.quality.memory, used, spare, (t) => t.grow > 0)) {
      tile.dispose();
      this.tiles.delete(tile.key);
    }
  }
}
