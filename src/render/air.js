// Sky with clouds, and the mist: a ray marched volume lit by the sun, with shafts of shade behind ridges.
import * as THREE from 'three';
import { ATMOSPHERE, LIGHT, TERRAIN_MAPS, NOISE, CURVE } from './glsl.js';
import { Pass, target } from './pass.js';

const HEAD = `precision highp float;
precision highp sampler2D;
in vec2 vUv;
${ATMOSPHERE}${LIGHT}${TERRAIN_MAPS}${NOISE}${CURVE}
uniform vec3 uEye;
uniform float uTime;
uniform mat4 uInverse; // clip space to directions from the camera
vec3 rayOf(vec2 uv) { vec4 p = uInverse * vec4(uv * 2.0 - 1.0, 1.0, 1.0); return normalize(p.xyz / p.w); }
`;

const SKY = `${HEAD}
out vec4 outColor;
uniform float uClouds;

float cloudShape(vec2 p) {
  vec2 w = vec2(fbm2(p * 0.7 + 3.1, 3), fbm2(p * 0.7 - 8.4, 3)) - 0.45;
  // Long thin streets of high cloud, stretched along the wind.
  return fbm2(vec2(p.x * 0.55 + p.y * 0.35, p.y * 1.5 - p.x * 0.5) + w * 1.6, 5);
}
void main() {
  vec3 d = rayOf(vUv);
  float eyeKm = uEye.y * 1e-3;
  vec3 c = skyColor(d, eyeKm);
  float cosSun = dot(d, uSun);
  float night = 1.0 - smoothstep(-0.10, -0.03, uSun.y);
  if (night > 0.0 && d.y > 0.0) {
    vec3 q = floor(d * 380.0);
    float star = step(0.9993, hash3(q)) * hash3(q + 7.0);
    c += vec3(0.8, 0.9, 1.0) * star * night * 0.004 * smoothstep(0.0, 0.3, d.y);
  }
  vec3 through = texture(tTransmittance, transmittanceUv(max(0.0, eyeKm), d.y)).rgb;
  c += through * SUN_COLOR * (smoothstep(0.999978, 0.9999895, cosSun) * 900.0) * step(-0.02, d.y);

  if (d.y > 0.004 && uClouds > 0.0) {
    float layer = 7600.0;
    float t = (layer - uEye.y) / (d.y + 0.012);
    vec2 p = (uEye.xz + d.xz * t) * 0.000055 + uTime * vec2(0.00035, 0.0001);
    float shape = cloudShape(p);
    float cover = smoothstep(0.50, 0.86, shape + 0.10 * uClouds) * uClouds;
    float toSun = cloudShape(p + normalize(uSun.xz) * 0.12);
    float thick = cover * (0.6 + 0.8 * shape);
    vec3 sun = sunlight(layer * 1e-3);
    vec3 lit = sun * (hg(cosSun, 0.72) * 1.3 + hg(cosSun, 0.2) * 0.8 + 0.06) * (0.55 + 0.9 * clamp(shape - toSun + 0.35, 0.0, 1.0));
    lit += ambient(vec3(0, 1, 0)) * 0.22;
    float haze = exp(-t / 120000.0);
    c = mix(c, mix(c, lit, haze), clamp(thick * 0.85, 0.0, 0.9) * smoothstep(0.004, 0.05, d.y));
  }
  outColor = vec4(c, 1.0);
}`;

const FOG = `${HEAD}
out vec4 outColor;
uniform sampler2D tDepth;
uniform sampler2D tMist;
uniform vec4 uMist;     // density 1/m, least depth, depth per metre of relief, 1 = snow in the air
uniform mat4 uProjectionInverse;
uniform float uFrame;
uniform float uSteps;

float mistAt(vec3 p, out float top) {
  vec2 m = texture(tMist, (p.xz - uFarBox.xy) * uFarBox.z).rg;
  float depth = clamp(m.g * uMist.z, uMist.y, 420.0);
  top = m.r + depth;
  float edge = clamp(depth * 0.4, 7.0, 90.0);
  float h = p.y - top;
  if (h > edge * 2.6) return 0.0;
  vec3 wind = vec3(uTime * 2.2, 0.0, uTime * 1.1);
  float n = noise3((p + wind) * vec3(0.0021, 0.006, 0.0021)) * 0.58 + noise3((p + wind * 1.7) * vec3(0.0076, 0.014, 0.0076)) * 0.42;
  return uMist.x * smoothstep(1.0, -1.0, (h + (0.5 - n) * edge * 3.6) / edge) * (0.55 + 0.9 * n);
}

void main() {
  vec3 d = rayOf(vUv);
  float depth = texture(tDepth, vUv).r;
  vec4 view = uProjectionInverse * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  bool sky = depth >= 1.0;
  float len = sky ? 60000.0 : min(length(view.xyz / view.w), 60000.0);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0), vec2(0.06711056, 0.00583715))));
  float c = dot(d, uSun);
  float pr = rayleighPhase(c);
  float pm = miePhase(c);
  float pf = mix(hg(c, 0.78), hg(c, 0.12), 0.45);
  vec3 up = ambient(vec3(0, 1, 0)) / PI;
  vec3 light = vec3(0.0);
  vec3 airThrough = vec3(1.0);
  float through = 1.0;
  float last = 0.0;
  for (float i = 0.0; i < uSteps; i++) {
    float t = len * pow((i + 1.0) / uSteps, 1.9);
    float dt = t - last;
    vec3 rel = d * (last + dt * jitter);
    last = t;
    vec3 p = unbend(rel) + uEye;
    float km = p.y * 1e-3;
    float top;
    float mist = mistAt(p, top);
    vec3 ray; float mie; vec3 ext;
    air(km, ray, mie, ext);
    // Beyond the hills the sky table already holds the light of the air; only the mist is added there.
    float airy = sky ? 0.0 : 1e-3;
    float lit = terrainShadowFast(p);
    vec3 sun = sunlight(km) * lit;
    float buried = max(0.0, top - p.y) * uMist.x;
    float reach = exp(-buried * 0.55 / max(uSun.y + 0.1, 0.16) * 0.35);
    vec3 fromAir = (sun * (ray * pr + mie * pm) + multiScatter(km) * SUN_COLOR * (ray + mie)) * airy;
    vec3 fromMist = (sun * reach * (pf + 0.055) + up * mix(0.45, 1.25, exp(-buried * 0.5))) * mist;
    float fade = exp(-(mist + mie * MIE_EXTINCT / MIE_SCATTER * airy) * dt);
    vec3 airFade = exp(-(ray + OZONE * 0.0) * airy * dt);
    vec3 total = max(vec3(mist) + ext * airy, 1e-9);
    light += through * airThrough * (fromAir + fromMist) * (1.0 - exp(-total * dt)) / total;
    through *= fade;
    airThrough *= airFade;
    if (through < 0.004) { through = 0.0; break; }
  }
  outColor = vec4(light, through);
}`;

const SETTLE = `precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D tNow;
uniform sampler2D tBefore;
uniform sampler2D tDepth;
uniform mat4 uProjectionInverse;
uniform mat4 uInverse;
uniform mat4 uBefore;   // directions from the previous camera to its clip space
uniform vec3 uMoved;
uniform float uKeep;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  ivec2 top = textureSize(tNow, 0) - 1;
  vec4 now = texelFetch(tNow, at, 0);
  vec4 low = now;
  vec4 high = now;
  vec4 sum = vec4(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec4 s = texelFetch(tNow, clamp(at + ivec2(x, y), ivec2(0), top), 0);
    low = min(low, s);
    high = max(high, s);
    sum += s;
  }
  vec4 mean = sum / 9.0;
  float depth = min(texture(tDepth, vUv).r, 0.9999999);
  vec4 view = uProjectionInverse * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 dir = uInverse * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 rel = normalize(dir.xyz / dir.w) * min(length(view.xyz / view.w), 40000.0);
  vec4 q = uBefore * vec4(rel + uMoved, 1.0);
  vec2 uv = q.xy / q.w * 0.5 + 0.5;
  bool inside = q.w > 0.0 && min(uv.x, uv.y) > 0.0 && max(uv.x, uv.y) < 1.0;
  vec4 before = clamp(texture(tBefore, uv), mix(mean, low, 1.25), mix(mean, high, 1.25));
  outColor = mix(mix(mean, now, 0.35), before, inside ? uKeep : 0.0);
}`;

export class Air {
  constructor(shared) {
    this.shared = shared;
    const common = { ...shared, uInverse: { value: new THREE.Matrix4() } };
    this.inverse = common.uInverse;
    this.clouds = { value: 1 };
    this.sky = new Pass(SKY, { ...common, uClouds: this.clouds }, { depthTest: true, depthFunc: THREE.LessEqualDepth });
    // Drawn at the far plane, behind everything.
    this.sky.material.vertexShader = this.sky.material.vertexShader.replace('position.xy, 0.0, 1.0', 'position.xy, 1.0, 1.0');
    const depth = { value: null };
    const projectionInverse = { value: new THREE.Matrix4() };
    this.fog = new Pass(FOG, { ...common, tDepth: depth, uProjectionInverse: projectionInverse, uFrame: { value: 0 }, uSteps: { value: 48 } });
    this.settle = new Pass(SETTLE, {
      tNow: { value: null }, tBefore: { value: null }, tDepth: depth, uProjectionInverse: projectionInverse, uInverse: common.uInverse,
      uBefore: { value: new THREE.Matrix4() }, uMoved: { value: new THREE.Vector3() }, uKeep: { value: 0 },
    });
    this.depth = depth;
    this.projectionInverse = projectionInverse;
    this.lastEye = new THREE.Vector3();
    this.lastMatrix = new THREE.Matrix4();
    this.frame = 0;
  }

  resize(width, height) {
    [this.raw, ...(this.history ?? [])].forEach((t) => t?.dispose());
    this.raw = target(width, height, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.history = [target(width, height), target(width, height)];
    this.fresh = true;
  }

  get texture() { return this.history[0].texture; }

  /** Forgets the previous frame, after a jump of the camera. */
  reset() { this.fresh = true; }

  setCamera(camera) {
    const turn = new THREE.Matrix4().extractRotation(camera.matrixWorld);
    this.inverse.value.copy(turn).multiply(camera.projectionMatrixInverse);
    this.projectionInverse.value.copy(camera.projectionMatrixInverse);
    this.matrix = camera.projectionMatrix.clone().multiply(turn.clone().invert());
  }

  renderFog(renderer, depthTexture, eye, steps) {
    this.depth.value = depthTexture;
    this.fog.uniforms.uFrame.value = this.frame++;
    this.fog.uniforms.uSteps.value = steps;
    this.fog.render(renderer, this.raw);
    const s = this.settle.uniforms;
    s.tNow.value = this.raw.texture;
    s.tBefore.value = this.history[0].texture;
    s.uMoved.value.copy(eye).sub(this.lastEye);
    s.uBefore.value.copy(this.lastMatrix);
    s.uKeep.value = this.fresh ? 0 : 0.9;
    this.settle.render(renderer, this.history[1]);
    this.history.reverse();
    this.lastEye.copy(eye);
    this.lastMatrix.copy(this.matrix);
    this.fresh = false;
  }
}
