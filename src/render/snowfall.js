// Snowflakes in a box that moves with the camera; each one wraps round, so there is no beginning or end.
import * as THREE from 'three';

const BOX = 60;

export class Snowfall {
  constructor(shared, air, count = 14000) {
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    this.shift = { value: new THREE.Vector3() };
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uShift: this.shift, uTime: shared.uTime, tAmbient: shared.tAmbient, tDepth: air.depth, uPixels: { value: 900 }, uAmount: { value: 0 } },
      vertexShader: /* glsl */`
        uniform vec3 uShift; uniform float uTime; uniform float uPixels;
        out float vAlpha; out float vDepth;
        void main() {
          vec3 fall = vec3(0.7, -1.5, 0.35) * uTime + vec3(sin(uTime * 0.7 + position.z * 40.0), 0.0, cos(uTime * 0.6 + position.x * 40.0)) * 0.5;
          vec3 p = (fract(position + (fall - uShift) / ${BOX.toFixed(1)}) - 0.5) * ${BOX.toFixed(1)};
          vec4 view = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * view;
          float d = -view.z;
          float size = 0.035 * uPixels / max(d, 0.5);
          gl_PointSize = clamp(size, 1.2, 9.0);
          vAlpha = clamp(size / 1.2, 0.0, 1.0) * smoothstep(${(BOX / 2).toFixed(1)}, ${(BOX / 4).toFixed(1)}, length(p)) * smoothstep(1.0, 4.0, d);
          vDepth = gl_Position.z / gl_Position.w * 0.5 + 0.5;
        }`,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform sampler2D tAmbient; uniform sampler2D tDepth; uniform float uAmount;
        in float vAlpha; in float vDepth; out vec4 outColor;
        void main() {
          if (texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r < vDepth) discard;
          float a = smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5)) * vAlpha * uAmount;
          outColor = vec4(texture(tAmbient, vec2(0.5, 0.95)).rgb * 0.85 * a, a * 0.7);
        }`,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.points);
  }

  move(eye) {
    // Only the position inside the box matters; keeping it small keeps it exact.
    this.shift.value.set(eye.x % BOX, eye.y % BOX, eye.z % BOX);
  }
}
