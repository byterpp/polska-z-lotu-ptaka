// Two square height maps that travel with the camera: 16 km across in detail and 75 km coarsely.
import * as THREE from 'three';
import { HeightField, DEM_SIZE, valleyFloor } from '../tiles/heights.js';
import { ShadowMap } from './shadows.js';

const LEVELS = { near: { zoom: 13, count: 5 }, far: { zoom: 10, count: 3 } };
const MIST_CELLS = 96;

function floatTexture(field) {
  const t = new THREE.DataTexture(field.data, field.n, field.n, THREE.RedFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

export class Region {
  constructor({ renderer, shared, pool }) {
    Object.assign(this, { renderer, shared, pool });
    this.current = null;
    this.turn = 0;
    Object.assign(shared, {
      tShadowNear: { value: null }, tShadowFar: { value: null }, tHeightNear: { value: null }, tHeightFar: { value: null }, tOpen: { value: null },
      uNearBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uFarBox: { value: new THREE.Vector4(0, 0, 1, 1) }, tMist: { value: null },
    });
  }

  async loadLevel(frame, name, x, z) {
    const { zoom, count } = LEVELS[name];
    const at = frame.tileAt(x, z, zoom);
    const tx = Math.round(at.x - count / 2);
    const ty = Math.round(at.y - count / 2);
    const { data } = await this.pool.run({ type: 'region', zoom, count, x: tx, y: ty });
    const box = frame.tileBox(zoom, tx, ty);
    const field = new HeightField(data, count * DEM_SIZE, box.x0, box.z0, box.size / DEM_SIZE);
    field.texture = floatTexture(field);
    return field;
  }

  /** Loads maps around a point and puts them to use when both are ready. */
  async open(frame, x, z) {
    const turn = ++this.turn;
    const [near, far] = await Promise.all([this.loadLevel(frame, 'near', x, z), this.loadLevel(frame, 'far', x, z)]);
    if (turn !== this.turn) { near.texture.dispose(); far.texture.dispose(); return false; }
    this.release();
    const farShadow = new ShadowMap(far);
    this.current = { frame, near, far, farShadow, nearShadow: new ShadowMap(near, farShadow), mist: this.makeMist(far) };
    this.current.nearShadow.makeOpenness(this.renderer);
    const s = this.shared;
    s.tHeightNear.value = near.texture;
    s.tHeightFar.value = far.texture;
    s.uNearBox.value.set(near.x0, near.z0, 1 / near.size, near.n);
    s.uFarBox.value.set(far.x0, far.z0, 1 / far.size, far.n);
    s.tOpen.value = this.current.nearShadow.open.texture;
    s.tMist.value = this.current.mist;
    this.sunKey = null;
    return true;
  }

  /** Valley floor and depth of the relief on a coarse grid; together they say how high the mist reaches. */
  makeMist(far) {
    const n = MIST_CELLS;
    const low = valleyFloor(far, n, 3);
    const upside = valleyFloor(new HeightField(far.data.map((h) => -h), far.n, far.x0, far.z0, far.texel), n, 3);
    const data = new Uint16Array(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      data[i * 4] = THREE.DataUtils.toHalfFloat(low[i]);
      data[i * 4 + 1] = THREE.DataUtils.toHalfFloat(Math.max(0, -upside[i] - low[i]));
      data[i * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
    }
    this.mistField = { low, n, far };
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  /** Follows a camera that has flown away from the middle of the maps. */
  follow(eye) {
    const { near, frame } = this.current ?? {};
    if (!near || this.moving || near.contains(eye.x, eye.z, near.size * 0.28)) return;
    this.moving = true;
    this.open(frame, eye.x, eye.z).catch(() => {}).finally(() => { this.moving = false; });
  }

  updateSun(sun) {
    if (!this.current) return;
    // Moving by less than a hundredth of a degree changes nothing visible.
    const key = `${sun.x.toFixed(4)},${sun.y.toFixed(4)},${sun.z.toFixed(4)}`;
    if (key === this.sunKey) return;
    this.sunKey = key;
    this.current.farShadow.update(this.renderer, sun);
    this.current.nearShadow.update(this.renderer, sun);
    this.shared.tShadowNear.value = this.current.nearShadow.texture;
    this.shared.tShadowFar.value = this.current.farShadow.texture;
  }

  height(x, z) {
    const { near, far } = this.current;
    return near.contains(x, z, near.texel) ? near.sample(x, z) : far.sample(x, z);
  }

  sees(from, to) {
    for (let i = 1; i < 60; i++) {
      const t = i / 60;
      const x = from.x + (to.x - from.x) * t;
      const z = from.z + (to.z - from.z) * t;
      if (this.height(x, z) > from.y + (to.y - from.y) * t) return false;
    }
    return true;
  }

  release() {
    if (!this.current) return;
    const { near, far, farShadow, nearShadow, mist } = this.current;
    [near.texture, far.texture, mist].forEach((t) => t.dispose());
    farShadow.dispose();
    nearShadow.dispose();
  }

  close() {
    this.turn++;
    this.release();
    this.current = null;
  }
}
