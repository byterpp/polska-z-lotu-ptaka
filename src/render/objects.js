// Shadow map for trees and buildings in the area ahead of the camera. Hills have their own (shadows.js).
import * as THREE from 'three';

const REACH = 2200; // how far towards the sun something can stand and still cast a shadow here

export class ObjectShadows {
  constructor(shared, size) {
    this.texture = { value: null };
    this.setSize(size);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, REACH * 2);
    this.camera.matrixAutoUpdate = false;
    this.scene = new THREE.Scene();
    this.matrix = { value: new THREE.Matrix4() };
    this.on = { value: 0 };
    this.focus = new THREE.Vector3();
    this.at = new THREE.Vector3(); // the camera of the shadow map in the local frame
    this.age = Infinity;
    Object.assign(shared, { tObjects: this.texture, uObjectsMatrix: this.matrix, uObjectsOn: this.on });
  }

  /** Pixels along a side. A small map is for slow devices, so it is also drawn less often. */
  setSize(size) {
    if (size === this.size) return;
    this.target?.depthTexture.dispose();
    this.target?.dispose();
    this.target = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    this.target.depthTexture = new THREE.DepthTexture(size, size, THREE.FloatType);
    this.texture.value = this.target.depthTexture;
    this.size = size;
    this.every = size < 2048 ? 6 : 3; // frames
    this.age = Infinity;
  }

  /**
   * `focus` is the middle of the lit area in the local frame, `width` its side in metres.
   * Drawn every few frames: nothing here moves by itself, so in between it is enough to shift the matrix by the flight.
   */
  update(renderer, things, eye, focus, sun, width) {
    this.on.value = things.length && sun.y > 0.004 ? 1 : 0;
    if (!this.on.value) { this.age = Infinity; return; }
    if (++this.age < this.every && things.length === this.count && this.focus.distanceToSquared(focus) < 900) {
      this.place(eye);
      return;
    }
    Object.assign(this, { age: 0, count: things.length });
    this.focus.copy(focus);
    const back = new THREE.Vector3(sun.x, sun.y, sun.z);
    const right = new THREE.Vector3(0, 1, 0).cross(back).normalize();
    const up = back.clone().cross(right);
    // Whole texels only, otherwise shadows crawl as the camera moves.
    const texel = width / this.size;
    const snap = (axis) => { const v = focus.dot(axis); return Math.round(v / texel) * texel - v; };
    const centre = focus.clone().addScaledVector(right, snap(right)).addScaledVector(up, snap(up));
    const c = this.camera;
    c.left = c.bottom = -width / 2;
    c.right = c.top = width / 2;
    c.updateProjectionMatrix();
    c.matrix.makeBasis(right, up, back);
    this.at.copy(centre).addScaledVector(back, REACH);
    this.place(eye);

    const flat = Math.hypot(sun.x, sun.z);
    const toSun = Math.min(REACH, 60 / Math.max(sun.y / flat, 0.02));
    this.scene.clear();
    const used = [];
    for (const { mesh, box } of things) {
      const half = box.size / 2;
      const x = box.x0 + half - focus.x;
      const z = box.z0 + half - focus.z;
      // Distance from the strip between the lit area and where its shadows come from.
      const along = Math.min(toSun, Math.max(0, (x * sun.x + z * sun.z) / flat));
      if (Math.hypot(x - (sun.x / flat) * along, z - (sun.z / flat) * along) > width * 0.71 + half * 1.42) continue;
      mesh.material = mesh.userData.depth;
      used.push([mesh, mesh.parent]);
    }
    for (const [mesh] of used) this.scene.add(mesh);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, c);
    for (const [mesh, parent] of used) { mesh.material = mesh.userData.material; parent?.add(mesh); }
  }

  /** Everything is drawn relative to the eye, so the matrix follows it. */
  place(eye) {
    const c = this.camera;
    c.matrix.setPosition(this.at.x - eye.x, this.at.y - eye.y, this.at.z - eye.z);
    c.updateMatrixWorld(true);
    this.matrix.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
  }
}
