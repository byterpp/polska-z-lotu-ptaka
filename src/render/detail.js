// Fine structure of the ground that no photo from an aeroplane can hold. Four patterns in one small texture that
// repeats without seams: grass (red), soil and gravel (green), forest floor (blue), cracked rock (alpha).
import * as THREE from 'three';
import { seeded } from '../core/random.js';

/** Bytes of the texture, n by n. Every pattern has its mean close to the middle, so far away it fades to nothing. */
export function groundPatterns(n = 256) {
  const random = seeded(5);
  const lattice = (period) => {
    const v = Float32Array.from({ length: period * period }, () => random());
    return (x, y) => {
      const [i, j] = [Math.floor(x), Math.floor(y)];
      const smooth = (t) => t * t * (3 - 2 * t);
      const [u, w] = [smooth(x - i), smooth(y - j)];
      const at = (a, b) => v[(((b % period) + period) % period) * period + (((a % period) + period) % period)];
      return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w;
    };
  };
  const sum = (periods) => {
    const parts = periods.map((p) => [p, lattice(p)]);
    return (x, y) => parts.reduce((s, [p, f], k) => s + f(x * p, y * p) * 0.6 ** k, 0) / parts.reduce((s, _, k) => s + 0.6 ** k, 0);
  };
  // Distances to the two nearest of scattered points give the cracks between blocks.
  const cells = (period) => {
    const p = Array.from({ length: period * period }, () => [random(), random()]);
    return (x, y) => {
      const [i, j] = [Math.floor(x * period), Math.floor(y * period)];
      let [a, b] = [9, 9];
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
        const q = p[((j + v + period) % period) * period + ((i + u + period) % period)];
        const d = Math.hypot(i + u + q[0] - x * period, j + v + q[1] - y * period);
        if (d < a) { b = a; a = d; } else if (d < b) b = d;
      }
      return [a, b];
    };
  };
  const [blades, tufts, clods, leaves, lumps, veins] = [sum([64, 128]), sum([10, 23]), sum([24, 61, 128]), sum([31, 90]), sum([7, 17, 40]), sum([9, 30, 80])];
  const [stones, big, small] = [cells(30), cells(6), cells(17)];
  const planes = [0, 1, 2, 3].map(() => new Float32Array(n * n));
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    const [x, y] = [i / n, j / n];
    planes[0][k] = blades(x, y) * 0.65 + tufts(x, y) * 0.5;
    planes[1][k] = clods(x, y) + Math.max(0, 0.22 - stones(x, y)[0]) * 1.6;
    planes[2][k] = lumps(x, y) * 0.7 + leaves(x, y) ** 2 * 0.7;
    const warp = (veins(x, y) - 0.5) * 0.06;
    const [c, d] = [big(x + warp, y - warp), small(x - warp, y + warp)];
    planes[3][k] = Math.min(1, (c[1] - c[0]) * 3.5) * 0.45 + Math.min(1, (d[1] - d[0]) * 3) * 0.25 + veins(x, y) * 0.5;
  }
  const out = new Uint8Array(n * n * 4);
  planes.forEach((p, c) => {
    const mean = p.reduce((a, b) => a + b) / p.length;
    const spread = Math.sqrt(p.reduce((a, b) => a + (b - mean) ** 2, 0) / p.length);
    p.forEach((v, k) => { out[k * 4 + c] = Math.max(0, Math.min(255, Math.round(128 + ((v - mean) / spread) * 40))); });
  });
  return out;
}

export function detailTexture(n = 256) {
  const t = new THREE.DataTexture(groundPatterns(n), n, n, THREE.RGBAFormat);
  Object.assign(t, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 3, needsUpdate: true });
  return t;
}
