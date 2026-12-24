// Shadows of mountains on the ground and in the air. See core/shadow.js for the recurrence.
import * as THREE from 'three';
import { shadowPasses } from '../core/shadow.js';
import { Pass, target } from './pass.js';

const HEAD = /* glsl */`precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tSource;
uniform float uCount;
uniform vec2 uStep;   // in texels
uniform float uDrop;  // metres the ray climbs over that step
uniform float uReach; // metres of that step
const float NOTHING = -1e5;
vec2 bilinear(sampler2D map, vec2 p, float n) {
  p -= 0.5;
  vec2 f = fract(p);
  ivec2 i = ivec2(floor(p));
  ivec2 top = ivec2(int(n) - 1);
  vec2 a = texelFetch(map, clamp(i, ivec2(0), top), 0).rg;
  vec2 b = texelFetch(map, clamp(i + ivec2(1, 0), ivec2(0), top), 0).rg;
  vec2 c = texelFetch(map, clamp(i + ivec2(0, 1), ivec2(0), top), 0).rg;
  vec2 d = texelFetch(map, clamp(i + ivec2(1, 1), ivec2(0), top), 0).rg;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
bool outside(vec2 p) { return min(p.x, p.y) < 0.0 || max(p.x, p.y) > uCount; }
`;

const START = `${HEAD}
void main() {
  vec2 p = gl_FragCoord.xy + uStep;
  outColor = vec4(outside(p) ? NOTHING : bilinear(tSource, p, uCount).r - uDrop, uReach, 0.0, 1.0);
}`;

const DOUBLE = `${HEAD}
uniform sampler2D tOuter;   // finished shadow of a wider, coarser map
uniform vec4 uOuterFrom;    // texel here -> texel there: scale, offset x, offset y, texels (0 = there is none)
void main() {
  vec2 here = texelFetch(tSource, ivec2(gl_FragCoord.xy), 0).rg;
  vec2 p = gl_FragCoord.xy + uStep;
  vec2 there = vec2(NOTHING, 0.0);
  if (!outside(p)) there = bilinear(tSource, p, uCount);
  else if (uOuterFrom.w > 0.0) there = bilinear(tOuter, p * uOuterFrom.x + uOuterFrom.yz, uOuterFrom.w);
  there += vec2(-uDrop, uReach);
  outColor = vec4(here.r >= there.r ? here : there, 0.0, 1.0);
}`;

const OPEN = `${HEAD}
uniform float uTexel;
void main() {
  vec2 p = vUv * uCount;
  float h = bilinear(tSource, p, uCount).r;
  float open = 0.0;
  for (int k = 0; k < 12; k++) {
    float a = (float(k) + 0.5) * 0.5235988;
    vec2 d = vec2(cos(a), sin(a));
    float steepest = 0.0;
    float t = 1.5;
    for (int i = 0; i < 11; i++) {
      steepest = max(steepest, (bilinear(tSource, p + d * t, uCount).r - h) / (t * uTexel));
      t *= 1.65;
    }
    open += 1.0 / (1.0 + steepest * steepest);
  }
  outColor = vec4(open / 12.0, 0.0, 0.0, 1.0);
}`;

const FLOAT = { type: THREE.FloatType, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };

/** Shadow of one square height map. The finished one is shown from pair[0] while the next is made in the other two. */
export class ShadowMap {
  constructor(region, outer) {
    const n = region.n;
    this.region = region;
    this.outer = outer;
    this.pair = [target(n, n, FLOAT), target(n, n, FLOAT), target(n, n, FLOAT)];
    this.open = target(Math.min(1024, n), Math.min(1024, n), { type: THREE.UnsignedByteType, format: THREE.RedFormat });
    const common = () => ({ tSource: { value: null }, uCount: { value: n }, uStep: { value: new THREE.Vector2() }, uDrop: { value: 0 }, uReach: { value: 0 } });
    this.start = new Pass(START, common());
    this.double = new Pass(DOUBLE, { ...common(), tOuter: { value: null }, uOuterFrom: { value: new THREE.Vector4() } });
    this.openPass = new Pass(OPEN, { ...common(), uTexel: { value: region.texel } });
  }

  get texture() { return this.pair[0].texture; }

  /** Puts the shadow just finished on show. */
  swap() { [this.pair[0], this.pair[1]] = [this.pair[1], this.pair[0]]; }

  makeOpenness(renderer) {
    this.openPass.uniforms.tSource.value = this.region.texture;
    this.openPass.render(renderer, this.open);
  }

  /**
   * Makes the shadow for a direction to the sun (unit vector), one pass at a time, so that the work can be
   * spread over frames; yields the texels drawn. The result waits in pair[1] for swap().
   * The outer map has to be finished for the same sun, and not yet swapped.
   */
  *compute(renderer, sun) {
    const flat = Math.hypot(sun.x, sun.z) || 1;
    // A sun below the horizon still lights high ridges through sunlight(); its rays are taken as level.
    const tan = Math.max(sun.y, 0.0005) / flat;
    const { n, texel } = this.region;
    const set = (pass, texels, source) => {
      pass.uniforms.uStep.value.set((sun.x / flat) * texels, (sun.z / flat) * texels);
      pass.uniforms.uDrop.value = texels * texel * tan;
      pass.uniforms.uReach.value = texels * texel;
      pass.uniforms.tSource.value = source;
    };
    set(this.start, 1, this.region.texture);
    this.start.render(renderer, this.pair[1]);
    yield n * n;
    if (this.outer) {
      const from = this.region;
      const to = this.outer.region;
      this.double.uniforms.tOuter.value = this.outer.pair[1].texture;
      this.double.uniforms.uOuterFrom.value.set(from.texel / to.texel, (from.x0 - to.x0) / to.texel, (from.z0 - to.z0) / to.texel, to.n);
    }
    for (let k = 0; k < shadowPasses(n); k++) {
      set(this.double, 2 ** k, this.pair[1].texture);
      this.double.render(renderer, this.pair[2]);
      [this.pair[1], this.pair[2]] = [this.pair[2], this.pair[1]];
      yield n * n;
    }
  }

  dispose() {
    this.pair.forEach((t) => t.dispose());
    this.open.dispose();
  }
}
