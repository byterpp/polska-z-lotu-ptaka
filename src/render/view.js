// Puts the picture together, frame by frame.
import * as THREE from 'three';
import { Atmosphere } from './atmosphere.js';
import { Air } from './air.js';
import { Finish } from './finish.js';
import { Region } from './region.js';
import { Terrain } from './terrain.js';
import { ObjectShadows } from './objects.js';
import { Snowfall } from './snowfall.js';
import { Facades } from './facades.js';
import { target } from './pass.js';
import { forTouch, renderRatio, tileLimit } from '../core/quality.js';

/** Air, ground and light of each mode. `mist` is density (1/m), least depth (m) and depth per metre of relief. */
export const LOOKS = {
  wschod: { haze: 1.2, mist: [0.0022, 10, 0.055], snow: 0, autumn: 0, clouds: 0.85, bounce: 0.12, key: 0.165, tint: [1.02, 1, 0.98], fall: 0 },
  mgla: { haze: 1.1, mist: [0.012, 15, 0.3], snow: 0, autumn: 1, clouds: 0.45, bounce: 0.18, key: 0.2, tint: [1.01, 1, 0.99], fall: 0 },
  snieg: { haze: 1.1, mist: [0.0014, 14, 0.05], snow: 1, autumn: 0, clouds: 0.6, bounce: 0.55, key: 0.24, tint: [0.99, 1, 1.02], fall: 1 },
};

export class View {
  constructor(canvas, pool, quality) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' });
    if (!renderer.extensions.has('EXT_color_buffer_float')) throw new Error('no float targets');
    renderer.extensions.get('OES_texture_float_linear');
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    this.renderer = renderer;
    this.camera = new THREE.PerspectiveCamera(52, 1, 3, 90000);
    this.camera.rotation.order = 'YXZ';
    this.eye = new THREE.Vector3(0, 1000, 0);
    this.sun = new THREE.Vector3(0.7, 0.1, 0.2).normalize();
    const shared = this.shared = {
      uHaze: { value: 1 }, uSun: { value: this.sun }, uEye: { value: this.eye }, uTime: { value: 0 },
      uSnow: { value: 0 }, uAutumn: { value: 0 }, uLamps: { value: 0 }, uMist: { value: new THREE.Vector4() },
    };
    this.atmosphere = new Atmosphere(shared);
    this.region = new Region({ renderer, shared, pool });
    this.objects = new ObjectShadows(shared, quality.shadows);
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.facades = new Facades({ renderer, shared, scene: this.scene });
    this.quality = quality;
    this.terrain = new Terrain({ renderer, shared, pool, scene: this.scene, quality: { ...quality, height: 900 } });
    this.air = new Air(shared);
    // The sky is drawn last in the scene itself: a pass of its own would copy the smoothed picture and depth twice.
    this.air.sky.mesh.renderOrder = 1e9;
    this.finish = new Finish(shared, this.air);
    this.snowfall = new Snowfall(shared, this.air);
    this.look = LOOKS.wschod;
    this.mix = 1;
    this.resize();
  }

  /** `touch`: a phone or tablet; `scale` shrinks the picture further on slow ones. */
  setQuality(quality, touch = false, scale = 1) {
    this.quality = touch ? forTouch(quality, scale) : quality;
    this.objects.setSize(this.quality.shadows);
    this.region.setQuality(this.quality.relief);
    this.resize();
  }

  resize() {
    const width = Math.max(2, this.canvas.clientWidth || innerWidth);
    const height = Math.max(2, this.canvas.clientHeight || innerHeight);
    this.renderer.setPixelRatio(renderRatio(this.quality, width, height, devicePixelRatio || 1));
    this.renderer.setSize(width, height, false);
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.camera.aspect = w / h;
    this.camera.fov = w > h ? 52 : 66; // a phone held upright would otherwise see a narrow slit
    this.camera.updateProjectionMatrix();
    this.main?.depthTexture?.dispose();
    this.main?.dispose();
    this.main = target(w, h, { depthBuffer: true, samples: this.quality.samples });
    this.main.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    this.air.resize(Math.ceil(w / this.quality.fogScale), Math.ceil(h / this.quality.fogScale));
    this.finish.resize(w, h);
    this.snowfall.material.uniforms.uPixels.value = h;
    this.terrain.setQuality({ ...this.quality, height: h, memory: tileLimit(this.quality, w * h) });
  }

  /** Changes the mode; the air and the snow cover change over about two seconds. */
  setLook(id, instant = false) {
    this.from = instant ? LOOKS[id] : this.currentLook();
    this.look = LOOKS[id];
    this.mix = instant ? 1 : 0;
  }

  currentLook() {
    if (this.mix >= 1 || !this.from) return this.look;
    const t = this.mix * this.mix * (3 - 2 * this.mix);
    const lerp = (a, b) => (Array.isArray(a) ? a.map((v, i) => lerp(v, b[i])) : a + (b - a) * t);
    return Object.fromEntries(Object.keys(this.look).map((k) => [k, lerp(this.from[k], this.look[k])]));
  }

  /** Point of the frame in clip coordinates, or null behind the camera. */
  project(x, y, z) {
    const p = new THREE.Vector3(x - this.eye.x, y - this.eye.y, z - this.eye.z);
    p.y -= (p.x * p.x + p.z * p.z) / (2 * 7.4e6);
    p.applyMatrix4(this.camera.matrixWorldInverse);
    return p.z > -1 ? null : p.applyMatrix4(this.camera.projectionMatrix);
  }

  /** Jump cut: no blending with what was on screen before. */
  cut() {
    this.air.reset();
    this.finish.fresh = true;
  }

  render(dt) {
    const { renderer, camera, eye, shared } = this;
    renderer.info.reset();
    this.mix = Math.min(1, this.mix + dt / 2);
    const look = this.currentLook();
    shared.uTime.value += dt;
    shared.uHaze.value = Math.round(look.haze * 100) / 100;
    shared.uSnow.value = look.snow;
    shared.uAutumn.value = look.autumn;
    shared.uMist.value.set(look.mist[0], look.mist[1], look.mist[2], 0);
    shared.uLamps.value = THREE.MathUtils.smoothstep(0.16 - this.sun.y, 0, 0.16);
    this.air.clouds.value = look.clouds;
    this.atmosphere.bounce.value = look.bounce;

    camera.position.set(0, 0, 0);
    camera.updateMatrixWorld(true);
    this.region.updateSun(this.sun);
    this.atmosphere.update(renderer, eye.y, shared.uHaze.value);
    this.terrain.update(camera, eye, dt);
    const models = this.facades.update(eye, this.terrain.isVisible, this.quality.sharp ?? 4);
    if (this.region.current) {
      const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).setY(0).normalize();
      const focus = eye.clone().addScaledVector(ahead, 620);
      focus.y = this.region.height(focus.x, focus.z);
      this.objects.update(renderer, [...(this.terrain.things ?? []), ...models], eye, focus, this.sun, 1500);
    }

    this.air.setCamera(camera);
    renderer.setRenderTarget(this.main);
    renderer.clear();
    this.scene.add(this.air.sky.mesh);
    renderer.render(this.scene, camera);
    this.air.renderFog(renderer, this.main.depthTexture, eye, this.quality.fogSteps);
    const picture = this.finish.composeTo(renderer, this.main.texture, this.air.texture);
    if (look.fall > 0.01) {
      this.snowfall.material.uniforms.uAmount.value = look.fall;
      this.snowfall.move(eye);
      renderer.setRenderTarget(picture);
      renderer.render(this.snowfall.scene, camera);
    }
    const f = this.finish.final.uniforms;
    // Before sunrise the picture stays darker than a camera on automatic would make it.
    f.uKey.value = look.key * (0.42 + 0.58 * THREE.MathUtils.smoothstep(this.sun.y, -0.09, 0.12));
    f.uTint.value.set(...look.tint);
    this.finish.render(renderer, null, dt);
  }
}
