// From light to a picture: air in front of things, glow, exposure, tone curve.
import * as THREE from 'three';
import { ATMOSPHERE } from './glsl.js';
import { Pass, target } from './pass.js';

const HEAD = 'precision highp float;\nprecision highp sampler2D;\nin vec2 vUv;\nout vec4 outColor;\n';

const COMPOSE = `${HEAD}${ATMOSPHERE}
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tFog;
uniform mat4 uProjectionInverse;
uniform vec3 uEye;
uniform mat4 uInverse;
float linear(float depth) { vec4 v = uProjectionInverse * vec4(0.0, 0.0, depth * 2.0 - 1.0, 1.0); return -v.z / v.w; }
void main() {
  float depth = texture(tDepth, vUv).r;
  vec3 color = texture(tScene, vUv).rgb;
  // The mist has half the resolution: of the four nearest samples trust those at a similar distance.
  vec2 size = vec2(textureSize(tFog, 0));
  vec2 p = vUv * size - 0.5;
  vec2 f = fract(p);
  ivec2 i = ivec2(floor(p));
  float here = linear(depth);
  vec4 fog = vec4(0.0);
  float sum = 0.0;
  for (int y = 0; y <= 1; y++) for (int x = 0; x <= 1; x++) {
    ivec2 q = clamp(i + ivec2(x, y), ivec2(0), ivec2(size) - 1);
    float there = linear(texture(tDepth, (vec2(q) + 0.5) / size).r);
    float w = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y) / (0.02 + abs(there - here) / here) + 1e-5;
    fog += texelFetch(tFog, q, 0) * w;
    sum += w;
  }
  fog /= sum;
  if (depth < 1.0) {
    // Red survives a long way through the air, blue does not.
    vec4 v = uProjectionInverse * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    float len = min(length(v.xyz / v.w), 60000.0) * 1e-3;
    vec4 dir = uInverse * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    float rise = normalize(dir.xyz / dir.w).y * len;
    float a = uEye.y * 1e-3;
    float b = max(0.0, a + rise);
    float path = abs(b - a) < 0.01 ? len * exp(-a / 8.0) : len * 8.0 * (exp(-a / 8.0) - exp(-b / 8.0)) / (b - a);
    color *= exp(-RAYLEIGH * path);
  }
  outColor = vec4(min(color * fog.a + fog.rgb, vec3(400.0)), 1.0);
}`;

const DOWN = `${HEAD}
uniform sampler2D tSource;
uniform float uFirst;
void main() {
  vec2 t = 1.0 / vec2(textureSize(tSource, 0));
  vec3 s = vec3(0.0);
  float sum = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = texture(tSource, vUv + vec2(x, y) * t * 1.4).rgb;
    float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
    if (uFirst > 0.5) w /= 1.0 + max(c.r, max(c.g, c.b)) * 2.0;
    s += c * w;
    sum += w;
  }
  outColor = vec4(s / sum, 1.0);
}`;

const UP = `${HEAD}
uniform sampler2D tSource;
uniform sampler2D tSharp;
void main() {
  vec2 t = 1.0 / vec2(textureSize(tSource, 0));
  vec3 s = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(tSource, vUv + vec2(x, y) * t).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0) / 16.0;
  outColor = vec4(mix(texture(tSharp, vUv).rgb, s, 0.62), 1.0);
}`;

const MEASURE = `${HEAD}
uniform sampler2D tSource;
uniform sampler2D tBefore;
uniform float uBlend;
void main() {
  float sum = 0.0;
  float weight = 0.0;
  vec3 hue = vec3(0.0);
  for (int y = 0; y < 16; y++) for (int x = 0; x < 24; x++) {
    vec2 uv = (vec2(x, y) + 0.5) / vec2(24.0, 16.0);
    vec3 c = texture(tSource, uv).rgb;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // The ground matters more than the sky, the middle more than the edges.
    float w = mix(1.0, 0.45, uv.y) * (1.2 - length(uv - 0.5));
    sum += log(max(l, 1e-6)) * w;
    hue += c / max(l, 1e-6) * w;
    weight += w;
  }
  outColor = mix(texelFetch(tBefore, ivec2(0), 0), vec4(hue / weight, sum / weight), uBlend);
}`;

const FINAL = `${HEAD}
uniform sampler2D tSource;
uniform sampler2D tGlow;
uniform sampler2D tLight;
uniform float uKey;
uniform float uGlow;
uniform float uTime;
uniform vec3 uTint;
uniform float uAdapt;
// AgX by Troy Sobotka, polynomial fit by Benjamin Wrensch.
vec3 agx(vec3 v) {
  v = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104) * v;
  v = clamp((log2(max(v, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 a = v * v;
  vec3 b = a * a;
  v = 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + 0.4298 * a + 0.1191 * v - 0.00232;
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = pow(max(v * uTint, 0.0), vec3(1.17));
  v = l + (v - l) * 1.18;
  return mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * v;
}
void main() {
  vec3 c = texture(tSource, vUv).rgb;
  c = mix(c, texture(tGlow, vUv).rgb, uGlow);
  vec4 seen = texelFetch(tLight, ivec2(0), 0);
  c *= uKey / max(exp(seen.a), 2e-5);
  // Like an eye, the camera half gets used to the colour of the light. A red dawn stays red, but not only red.
  vec3 hue = max(seen.rgb, 0.05);
  vec3 balance = pow(vec3(1.0) / hue, vec3(uAdapt));
  c *= balance / dot(balance * hue, vec3(0.2126, 0.7152, 0.0722));
  vec2 q = vUv - 0.5;
  c *= 1.0 - dot(q, q) * 0.42;
  c = clamp(agx(c), 0.0, 1.0);
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(0.06711056, 0.00583715))));
  outColor = vec4(c + (grain - 0.5) / 255.0, 1.0);
}`;

export class Finish {
  constructor(shared, air) {
    this.compose = new Pass(COMPOSE, { uHaze: shared.uHaze, uEye: shared.uEye, tScene: { value: null }, tDepth: air.depth, tFog: { value: null }, uProjectionInverse: air.projectionInverse, uInverse: air.inverse });
    this.down = new Pass(DOWN, { tSource: { value: null }, uFirst: { value: 0 } });
    this.up = new Pass(UP, { tSource: { value: null }, tSharp: { value: null } });
    this.measure = new Pass(MEASURE, { tSource: { value: null }, tBefore: { value: null }, uBlend: { value: 1 } });
    this.final = new Pass(FINAL, { tSource: { value: null }, tGlow: { value: null }, tLight: { value: null }, uKey: { value: 0.16 }, uGlow: { value: 0.07 }, uTime: shared.uTime, uTint: { value: new THREE.Vector3(1, 1, 1) }, uAdapt: { value: 0.42 } });
    const one = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.light = [target(1, 1, one), target(1, 1, one)];
    this.fresh = true;
  }

  resize(width, height) {
    [this.picture, ...(this.downs ?? []), ...(this.ups ?? [])].forEach((t) => t?.dispose());
    this.picture = target(width, height);
    const sizes = Array.from({ length: 6 }, (_, i) => [Math.max(2, width >> (i + 1)), Math.max(2, height >> (i + 1))]);
    this.downs = sizes.map(([w, h]) => target(w, h));
    this.ups = sizes.slice(0, -1).map(([w, h]) => target(w, h));
  }

  /** Everything up to the picture in linear light; things like falling snow can still be added to it. */
  composeTo(renderer, scene, fog) {
    this.compose.uniforms.tScene.value = scene;
    this.compose.uniforms.tFog.value = fog;
    this.compose.render(renderer, this.picture);
    return this.picture;
  }

  render(renderer, out, dt) {
    let source = this.picture.texture;
    this.downs.forEach((t, i) => {
      this.down.uniforms.tSource.value = source;
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.down.render(renderer, t);
      source = t.texture;
    });
    for (let i = this.ups.length - 1; i >= 0; i--) {
      this.up.uniforms.tSource.value = source;
      this.up.uniforms.tSharp.value = this.downs[i].texture;
      this.up.render(renderer, this.ups[i]);
      source = this.ups[i].texture;
    }
    this.measure.uniforms.tSource.value = this.downs[3].texture;
    this.measure.uniforms.tBefore.value = this.light[0].texture;
    this.measure.uniforms.uBlend.value = this.fresh ? 1 : 1 - Math.exp(-dt * 1.4);
    this.measure.render(renderer, this.light[1]);
    this.light.reverse();
    this.fresh = false;
    const f = this.final.uniforms;
    f.tSource.value = this.picture.texture;
    f.tGlow.value = source;
    f.tLight.value = this.light[0].texture;
    this.final.render(renderer, out);
  }
}
