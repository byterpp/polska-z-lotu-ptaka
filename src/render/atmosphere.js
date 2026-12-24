// Tables of the atmosphere after S. Hillaire, "A Scalable and Production Ready Sky and Atmosphere
// Rendering Technique" (2020): transmittance, multiple scattering, the sky from the camera, and
// the light the sky casts on surfaces.
import { ATMOSPHERE, LIGHT } from './glsl.js';
import { Pass, target } from './pass.js';

const HEAD = `precision highp float;\nin vec2 vUv;\nout vec4 outColor;\n${ATMOSPHERE}`;

const TRANSMITTANCE = `${HEAD}
void main() {
  vec2 q = (gl_FragCoord.xy - 0.5) / vec2(255.0, 63.0);
  float H = sqrt(RT * RT - RG * RG);
  float rho = H * q.y;
  float r = sqrt(rho * rho + RG * RG);
  float h = r - RG;
  float low = RT - r;
  float d = low + q.x * (rho + H - low);
  float mu = d <= 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 depth = vec3(0.0);
  for (int i = 0; i < 48; i++) {
    vec3 a; float b; vec3 e;
    air(heightAlong(h, mu, d * (float(i) + 0.5) / 48.0), a, b, e);
    depth += e * d / 48.0;
  }
  outColor = vec4(exp(-depth), 1.0);
}`;

const MULTI = `${HEAD}
uniform sampler2D tTransmittance;
vec3 sunAt(float h, float mu) {
  float dip = sqrt(max(0.0, h * (h + 2.0 * RG))) / (RG + h);
  return texture(tTransmittance, transmittanceUv(h, mu)).rgb * smoothstep(-0.0052, 0.0052, mu + dip);
}
void main() {
  vec2 q = (gl_FragCoord.xy - 0.5) / 31.0;
  float mus = q.x * 2.0 - 1.0;
  float h = max(0.01, q.y * 100.0);
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - mus * mus)), mus, 0.0);
  vec3 light = vec3(0.0);
  vec3 again = vec3(0.0);
  for (int k = 0; k < 64; k++) {
    float y = 1.0 - (float(k) + 0.5) / 32.0;
    float a = float(k) * 2.399963;
    vec3 d = vec3(cos(a) * sqrt(1.0 - y * y), y, sin(a) * sqrt(1.0 - y * y));
    float ground = toGround(h, d.y);
    float len = ground >= 0.0 ? ground : toTop(h, d.y);
    vec3 through = vec3(1.0);
    vec3 up = normalize(vec3(0.0, RG + h, 0.0));
    for (int i = 0; i < 20; i++) {
      float t = len * (float(i) + 0.5) / 20.0;
      vec3 p = vec3(0.0, RG + h, 0.0) + d * t;
      float hp = heightAlong(h, d.y, t);
      vec3 ray; float mie; vec3 ext;
      air(hp, ray, mie, ext);
      vec3 scatter = ray + mie;
      vec3 s = exp(-ext * len / 20.0);
      vec3 part = through * (1.0 - s) / max(ext, 1e-7);
      light += scatter * sunAt(hp, dot(normalize(p), sun)) * part / (4.0 * PI);
      again += scatter * part;
      through *= s;
    }
    if (ground >= 0.0) {
      vec3 n = normalize(vec3(0.0, RG + h, 0.0) + d * len);
      light += through * sunAt(0.0, dot(n, sun)) * max(0.0, dot(n, sun)) * 0.3 / PI;
    }
  }
  light /= 64.0;
  again /= 64.0;
  outColor = vec4(light / (1.0 - min(again, 0.95)), 1.0);
}`;

const SKY = `${HEAD}${LIGHT}
uniform float uEyeKm;
void main() {
  vec2 q = (gl_FragCoord.xy - 0.5) / vec2(191.0, 127.0);
  float azimuth = q.x * q.x * PI;
  float s = q.y * 2.0 - 1.0;
  float dip = asin(clamp(sqrt(uEyeKm * (uEyeKm + 2.0 * RG)) / (RG + uEyeKm), 0.0, 1.0));
  float elevation = clamp(sign(s) * s * s * 0.5 * PI - dip, -0.5 * PI, 0.5 * PI);
  vec3 d = vec3(cos(elevation) * cos(azimuth), sin(elevation), cos(elevation) * sin(azimuth));
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - uSun.y * uSun.y)), uSun.y, 0.0);
  float ground = toGround(uEyeKm, d.y);
  float len = ground >= 0.0 && s < 0.0 ? ground : min(toTop(uEyeKm, d.y), 900.0);
  float c = dot(d, sun);
  float pr = rayleighPhase(c);
  float pm = miePhase(c);
  vec3 light = vec3(0.0);
  vec3 through = vec3(1.0);
  float last = 0.0;
  for (int i = 0; i < 40; i++) {
    float t = len * pow((float(i) + 1.0) / 40.0, 2.0);
    float mid = mix(last, t, 0.5);
    float dt = t - last;
    last = t;
    float h = heightAlong(uEyeKm, d.y, mid);
    vec3 up = normalize(vec3(0.0, RG + uEyeKm, 0.0) + d * mid);
    float mu = dot(up, sun);
    float low = sqrt(max(0.0, h * (h + 2.0 * RG))) / (RG + h);
    vec3 direct = texture(tTransmittance, transmittanceUv(h, mu)).rgb * smoothstep(-0.0052, 0.0052, mu + low);
    vec3 multi = texture(tMulti, vec2((mu * 0.5 + 0.5) * (31.0 / 32.0) + 0.5 / 32.0, clamp(h / 100.0, 0.0, 1.0) * (31.0 / 32.0) + 0.5 / 32.0)).rgb;
    vec3 ray; float mie; vec3 ext;
    air(h, ray, mie, ext);
    vec3 source = (direct * (ray * pr + mie * pm) + multi * (ray + mie)) * SUN_COLOR;
    vec3 fade = exp(-ext * dt);
    light += through * source * (1.0 - fade) / max(ext, 1e-7);
    through *= fade;
  }
  outColor = vec4(light, 1.0);
}`;

const AMBIENT = `${HEAD}${LIGHT}
uniform float uEyeKm;
uniform float uBounce;
void main() {
  vec2 q = (gl_FragCoord.xy - 0.5) / vec2(15.0, 7.0);
  float azimuth = q.x * PI;
  float elevation = (q.y - 0.5) * PI;
  vec2 east = normalize(uSun.xz + 1e-6);
  vec2 side = vec2(-east.y, east.x);
  vec3 n = vec3(0.0, sin(elevation), 0.0);
  n.xz = (east * cos(azimuth) + side * sin(azimuth)) * cos(elevation);
  vec3 t = normalize(abs(n.y) < 0.9 ? cross(n, vec3(0, 1, 0)) : cross(n, vec3(1, 0, 0)));
  vec3 b = cross(n, t);
  // Brightness of the ground: sunlight plus a guess of the sky above it.
  vec3 above = skyColor(vec3(0, 1, 0), uEyeKm) * 0.6 + skyColor(normalize(vec3(uSun.x, 0.25, uSun.z)), uEyeKm) * 0.2 + skyColor(normalize(vec3(-uSun.x, 0.25, -uSun.z)), uEyeKm) * 0.2;
  vec3 ground = uBounce * (above + sunlight(uEyeKm) * max(uSun.y, 0.0) / PI);
  vec3 sum = vec3(0.0);
  for (int k = 0; k < 128; k++) {
    float r2 = (float(k) + 0.5) / 128.0;
    float a = float(k) * 2.399963;
    vec3 d = normalize((t * cos(a) + b * sin(a)) * sqrt(r2) + n * sqrt(1.0 - r2));
    sum += d.y > 0.0 ? min(skyColor(d, uEyeKm), vec3(0.6)) : ground;
  }
  outColor = vec4(sum / 128.0 * PI + vec3(0.6, 0.8, 1.3) * 1.5e-4, 1.0);
}`;

export class Atmosphere {
  constructor(shared) {
    this.transmittance = target(256, 64);
    this.multi = target(32, 32);
    this.sky = target(192, 128);
    this.light = target(16, 8);
    this.eyeKm = { value: 1 };
    this.bounce = { value: 0.12 };
    shared.tTransmittance = { value: this.transmittance.texture };
    shared.tMulti = { value: this.multi.texture };
    shared.tSky = { value: this.sky.texture };
    shared.tAmbient = { value: this.light.texture };
    const { uHaze, tTransmittance, tMulti, tSky, uSun } = shared;
    this.passes = [
      [new Pass(TRANSMITTANCE, { uHaze }), this.transmittance],
      [new Pass(MULTI, { uHaze, tTransmittance }), this.multi],
      [new Pass(SKY, { uHaze, tTransmittance, tMulti, uSun, uEyeKm: this.eyeKm, tSky: { value: null }, tAmbient: { value: null } }), this.sky],
      [new Pass(AMBIENT, { uHaze, tTransmittance, tMulti, tSky, uSun, uEyeKm: this.eyeKm, uBounce: this.bounce, tAmbient: { value: null } }), this.light],
    ];
    this.haze = null;
    this.sun = shared.uSun.value;
    this.made = null; // what the last two tables were made for
  }

  update(renderer, eyeHeight, haze) {
    const now = [eyeHeight / 1000, this.sun.y, this.bounce.value];
    // A few metres of height or a hundredth of the sun's width cannot be seen; the tables lie around the sun, so its direction does not matter.
    const same = this.haze === haze && this.made && Math.abs(now[0] - this.made[0]) < 0.004 && Math.abs(now[1] - this.made[1]) < 5e-5 && Math.abs(now[2] - this.made[2]) < 0.002;
    if (same) return;
    this.made = now;
    this.eyeKm.value = Math.max(0.005, now[0]);
    // The first two tables depend on the air alone.
    const from = this.haze === haze ? 2 : 0;
    this.haze = haze;
    for (const [pass, to] of this.passes.slice(from)) pass.render(renderer, to);
  }
}
