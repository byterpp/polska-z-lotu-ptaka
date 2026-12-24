// Models of plants, grown from rules: trunks, branches and cards with leaves painted on a small canvas.
// Every model stands on y = 0, is about 1 high and fits in a ball of radius BALL around (0, 0.5, 0).
import * as THREE from 'three';
import { seeded } from '../core/random.js';
import { SPECIES } from '../tiles/trees.js';

export const BALL = 0.6;
const LOW = 0.6; // bushes and grass are wide at the ground, where the ball is narrow
const CELL = 512;
const CELLS = { broad: [0, 0], birch: [1, 0], spruce: [2, 0], pine: [0, 1], grass: [1, 1], bark: [2, 1] };

/** Sprays of leaves: red holds brightness, green and blue the way a single leaf is turned, alpha the outline. */
export function leafTexture(size = CELL) {
  const canvas = new OffscreenCanvas(size * 3, size * 2);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const random = seeded(77);
  const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  const tone = (v) => `rgb(${byte(v)},${byte(random())},${byte(random())})`;
  const cell = (name, draw) => {
    const [i, j] = CELLS[name];
    g.save();
    g.beginPath();
    g.rect(i * size + 4, j * size + 4, size - 8, size - 8);
    g.clip();
    g.translate(i * size, j * size);
    g.scale(size, size);
    g.lineCap = 'round';
    draw();
    g.restore();
  };
  const line = (x0, y0, x1, y1, width, v) => { g.strokeStyle = tone(v); g.lineWidth = width; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
  const leaf = (x, y, long, wide, angle, v) => { g.fillStyle = tone(v); g.beginPath(); g.ellipse(x, y, long, wide, angle, 0, 7); g.fill(); };
  // Leaves lie in layers: dark ones behind, bright ones on top.
  const spray = (count, long, wide, reach) => {
    for (let k = 0; k < 9; k++) { const a = random() * 6.283; line(0.5, 0.5, 0.5 + Math.cos(a) * reach * 0.8, 0.5 + Math.sin(a) * reach * 0.8, 0.007, 0.25); }
    for (let k = 0; k < count; k++) {
      const depth = k / count;
      const a = random() * 6.283;
      const lobes = 0.72 + 0.28 * Math.sin(a * 5 + 1.3) * Math.sin(a * 3);
      const r = Math.sqrt(random()) * reach * lobes;
      leaf(0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r, long * (0.7 + random() * 0.6), wide * (0.7 + random() * 0.6), random() * 6.283, 0.06 + depth * 0.46 + random() * 0.34);
    }
  };
  cell('broad', () => spray(620, 0.02, 0.0115, 0.47));
  cell('birch', () => {
    // Thin hanging twigs with small leaves.
    for (let k = 0; k < 34; k++) {
      let x = 0.12 + random() * 0.76;
      let y = 0.03 + random() * 0.25;
      const drift = (random() - 0.5) * 0.012;
      const end = y + 0.25 + random() * 0.5;
      while (y < Math.min(0.97, end)) {
        line(x, y, x + drift, y + 0.02, 0.004, 0.25);
        for (let q = 0; q < 2; q++) leaf(x + (random() - 0.5) * 0.05, y + random() * 0.02, 0.014, 0.01, random() * 6.283, 0.1 + (k / 34) * 0.45 + random() * 0.35);
        x += drift; y += 0.02;
      }
    }
  });
  cell('spruce', () => {
    // One branch from the trunk on the left to its tip on the right, side twigs swept forward.
    for (let layer = 0; layer < 2; layer++) for (let k = 0; k < 44; k++) {
      const t = (k + random()) / 44;
      const x = 0.02 + t * 0.9;
      const long = (1 - t) ** 0.7 * 0.42 + 0.05;
      const side = k % 2 ? 1 : -1;
      const a = side * (0.75 + random() * 0.35);
      const [ex, ey] = [x + Math.cos(a) * long * 0.75, 0.5 + Math.sin(a) * long];
      const v = 0.12 + layer * 0.24 + random() * 0.26;
      for (let q = 0; q < 1; q += 0.035) {
        const [px, py] = [x + (ex - x) * q, 0.5 + (ey - 0.5) * q + q * q * 0.02];
        if (px > 0.98) break;
        const n = 0.026 * (1 - q * 0.6);
        for (const s of [-1, 1]) line(px, py, px + Math.cos(a + s * 0.9) * n, py + Math.sin(a + s * 0.9) * n, 0.005, v + random() * 0.18);
      }
    }
    line(0, 0.5, 0.9, 0.5, 0.012, 0.2);
  });
  cell('pine', () => {
    // Tufts of long needles.
    for (let k = 0; k < 30; k++) {
      const a = random() * 6.283;
      const r = Math.sqrt(random()) * 0.36;
      const [x, y] = [0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r];
      line(0.5, 0.5, x, y, 0.008, 0.22);
      for (let q = 0; q < 34; q++) { const b = random() * 6.283; const n = 0.06 + random() * 0.05; line(x, y, x + Math.cos(b) * n, y + Math.sin(b) * n, 0.0055, 0.08 + (k / 30) * 0.46 + random() * 0.32); }
    }
  });
  cell('grass', () => {
    for (let k = 0; k < 150; k++) {
      const x = 0.08 + random() * 0.84;
      const top = 0.95 - (0.35 + random() * 0.55) * (1 - Math.abs(x - 0.5) * 0.9);
      const lean = (random() - 0.5) * 0.22 + (x - 0.5) * 0.15;
      g.strokeStyle = tone(0.25 + (k / 150) * 0.35 + random() * 0.25);
      g.lineWidth = 0.006 + random() * 0.006;
      g.beginPath();
      g.moveTo(x, 0.99);
      g.quadraticCurveTo(x, (top + 0.99) / 2, x + lean, top);
      g.stroke();
    }
  });
  cell('bark', () => {
    g.fillStyle = tone(0.45);
    g.fillRect(0, 0, 1, 1);
    for (let k = 0; k < 260; k++) { const x = random(); const y = random(); line(x, y, x + (random() - 0.5) * 0.03, y + 0.05 + random() * 0.15, 0.004 + random() * 0.012, 0.2 + random() * 0.5); }
  });
  const picture = g.getImageData(0, 0, canvas.width, canvas.height);
  // Around the leaves goes the average, so that small copies of the picture do not get dark edges.
  for (let k = 0; k < picture.data.length; k += 4) if (picture.data[k + 3] < 8) picture.data.set([100, 128, 128], k);
  const t = new THREE.DataTexture(new Uint8Array(picture.data.buffer), canvas.width, canvas.height, THREE.RGBAFormat);
  Object.assign(t, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return t;
}

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

class Plant {
  constructor(seed) {
    Object.assign(this, { random: seeded(seed), position: [], normal: [], uv: [], extra: [], index: [] });
  }

  vertex(p, n, uv, shade, wood) {
    this.position.push(...p);
    this.normal.push(...unit(n));
    this.uv.push(...uv);
    this.extra.push(shade, wood);
    return this.position.length / 3 - 1;
  }

  /** A flat card with a picture: `side` and `up` are its half sides, `light(p)` gives normal and shade. */
  card(cell, middle, side, up, light) {
    const [i, j] = CELLS[cell];
    const ids = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
      const p = add(add(middle, side, a), up, b);
      const { n, shade } = light(p);
      return this.vertex(p, n, [(i + 0.5 + a * 0.49) / 3, (j + 0.5 - b * 0.49) / 2], shade, 0);
    });
    this.index.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }

  /** A tapering piece of wood between two points. */
  wood(a, b, ra, rb, sides, shade = 0.8) {
    const axis = unit(add(b, a, -1));
    const u = unit(cross(axis, Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const v = cross(axis, u);
    const [i, j] = CELLS.bark;
    const rings = [[a, ra, 0.98], [b, rb, 0.02]].map(([c, r, t]) => Array.from({ length: sides + 1 }, (_, k) => {
      const w = (k / sides) * Math.PI * 2;
      const n = add(u.map((q) => q * Math.cos(w)), v, Math.sin(w));
      return this.vertex(add(c, n, r), n, [(i + 0.02 + (k / sides) * 0.96) / 3, (j + t) / 2], shade, 1);
    }));
    for (let k = 0; k < sides; k++) this.index.push(rings[0][k], rings[0][k + 1], rings[1][k + 1], rings[0][k], rings[1][k + 1], rings[1][k]);
  }

  /** Random direction. */
  ball() {
    const y = this.random() * 2 - 1;
    const a = this.random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  }

  geometry(scale = 1) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.position.map((v) => v * scale)), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.normal), 3));
    g.setAttribute('leaf', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('extra', new THREE.BufferAttribute(new Float32Array(this.extra), 2));
    g.setIndex(this.index);
    return g;
  }
}

/** Leaves on a few overlapping lobes. Cards look outwards at random angles, light sees a round crown. */
function crown(t, cell, lobes, cards, size, middle, hang = 0) {
  const total = lobes.reduce((s, l) => s + l.r ** 2, 0);
  const high = Math.max(...lobes.map((l) => l.at[1] + l.r));
  const low = Math.min(...lobes.map((l) => l.at[1] - l.r));
  for (const lobe of lobes) {
    for (let k = Math.max(3, Math.round((cards * lobe.r ** 2) / total)); k > 0; k--) {
      const d = t.ball();
      if (d[1] < -0.55) d[1] *= -0.6;
      const deep = 0.55 + 0.4 * Math.sqrt(t.random());
      const p = add(lobe.at, [d[0], d[1] * (lobe.flat ?? 0.85), d[2]], lobe.r * deep);
      const face = unit(add(d, t.ball(), 0.75));
      let side = unit(cross(face, Math.abs(face[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0]));
      let up = cross(side, face);
      if (hang) up = unit([up[0] * (1 - hang), Math.abs(up[1]) + hang, up[2] * (1 - hang)]);
      else { const w = t.random() * 6.283; [side, up] = [add(side.map((q) => q * Math.cos(w)), up, Math.sin(w)), add(up.map((q) => q * Math.cos(w)), side, -Math.sin(w))]; }
      const s = size * (0.7 + t.random() * 0.65);
      const tone = 0.72 + 0.4 * t.random(); // sprays differ, or the crown looks like one smooth ball
      t.card(cell, p, side.map((q) => q * s), up.map((q) => q * s * (hang ? 1.25 : 1)), (q) => {
        const local = add(q, lobe.at, -1);
        const whole = add(q, middle, -1);
        const height = (q[1] - low) / (high - low);
        return { n: add(add(unit(local), unit(whole), 0.55), [0, 0.2, 0]), shade: Math.min(1, (0.08 + 0.92 * Math.min(1, Math.hypot(...local) / lobe.r) ** 2) * (0.42 + 0.63 * height) * tone) };
      });
    }
  }
}

/** Broad trees come in three habits: round, tall and spreading. Boughs are uneven, with gaps between them. */
function broadleaf(seed, habit = 0) {
  const t = new Plant(seed);
  const middle = [0, 0.6, 0];
  const [wide, high] = [[1, 1], [0.78, 1.12], [1.14, 0.9]][habit % 3];
  const lean = (t.random() - 0.5) * 0.08;
  const lobes = [{ at: [lean, 0.6, 0], r: 0.21 }];
  const count = 9;
  t.wood([0, -0.03, 0], [lean * 0.5, 0.34, 0], 0.026, 0.019, 6);
  for (let k = 0; k < count; k++) {
    const a = ((k + t.random() * 0.9) / count) * Math.PI * 2;
    const y = 0.38 + (((k * 4) % count) / count) * 0.4 * high;
    const out = wide * (0.21 * Math.sqrt(Math.max(0.2, 1 - ((y - 0.56) / 0.36) ** 2)) * (0.7 + t.random() * 0.5));
    const at = [Math.cos(a) * out + lean, y, Math.sin(a) * out];
    lobes.push({ at, r: 0.075 + t.random() ** 1.5 * 0.095, flat: 0.65 + t.random() * 0.4 });
    t.wood([0, 0.24 + k * 0.02, 0], at, 0.012, 0.004, 3, 0.6);
  }
  lobes.push({ at: [lean + (t.random() - 0.5) * 0.12, 0.84, (t.random() - 0.5) * 0.12], r: 0.09 + t.random() * 0.05 });
  crown(t, 'broad', lobes, 146, 0.08, middle);
  return t.geometry();
}

function birch(seed) {
  const t = new Plant(seed);
  t.wood([0, -0.03, 0], [0.015, 0.5, 0], 0.014, 0.009, 5, 1);
  t.wood([0.015, 0.5, 0], [0, 0.92, 0.01], 0.009, 0.002, 4, 0.9);
  const lobes = [];
  for (let k = 0; k < 10; k++) {
    const y = 0.36 + (k / 10) * 0.54;
    const a = k * 2.4 + t.random();
    const out = 0.12 * Math.sin(Math.min(1, (1 - y) * 1.9 + 0.15) * 1.57);
    const at = [Math.cos(a) * out, y, Math.sin(a) * out];
    lobes.push({ at, r: 0.075 + 0.05 * (1 - y) + t.random() * 0.03, flat: 1.1 });
    t.wood([0.01, y - 0.04, 0], at, 0.005, 0.002, 3, 0.7);
  }
  crown(t, 'birch', lobes, 175, 0.05, [0, 0.6, 0], 0.45);
  return t.geometry();
}

function spruce(seed) {
  const t = new Plant(seed);
  t.wood([0, -0.03, 0], [0, 0.97, 0], 0.017, 0.002, 5, 0.6);
  const levels = 17;
  for (let k = 0; k < levels; k++) {
    const h = k / (levels - 1);
    const y = 0.08 + h ** 0.92 * 0.87;
    const reach = (0.2 * (1 - h) ** 0.85 + 0.018) * (0.88 + t.random() * 0.24);
    const branches = Math.round(7 - h * 3);
    for (let b = 0; b < branches; b++) {
      const a = ((b + (k % 2) * 0.5 + t.random() * 0.35) / branches) * Math.PI * 2;
      const long = reach * (0.8 + t.random() * 0.35);
      const drop = (0.34 - h * 0.75) * long; // low branches hang, the top ones reach up
      const out = [Math.cos(a), 0, Math.sin(a)];
      const across = [-Math.sin(a), 0, Math.cos(a)];
      const roll = (t.random() - 0.5) * 0.9;
      const wide = long * (0.52 + t.random() * 0.15);
      const light = (p) => { const r = Math.hypot(p[0], p[2]) / (reach + 1e-3); return { n: [p[0] / (reach + 0.02), 0.55, p[2] / (reach + 0.02)], shade: Math.min(1, (0.3 + 0.7 * Math.min(1, r)) * (0.7 + 0.35 * h)) }; };
      t.card('spruce', [out[0] * long * 0.5, y - drop * 0.5, out[2] * long * 0.5], [out[0] * long * 0.5, -drop * 0.5, out[2] * long * 0.5], [across[0] * wide * 0.5, roll * wide * 0.5, across[2] * wide * 0.5], light);
      // A second, steep card under the branch: twigs hang from it like a curtain.
      if (b % 2 === 0) t.card('spruce', [out[0] * long * 0.45, y - drop * 0.5 - wide * 0.12, out[2] * long * 0.45], [out[0] * long * 0.45, -drop * 0.45, out[2] * long * 0.45], [across[0] * wide * 0.12, wide * 0.34, across[2] * wide * 0.12], (p) => { const l = light(p); return { ...l, shade: l.shade * 0.8 }; });
    }
  }
  t.card('spruce', [0, 0.955, 0], [0, 0.05, 0], [0.014, 0, 0], () => ({ n: [0, 1, 0], shade: 1 }));
  return t.geometry();
}

function pine(seed) {
  const t = new Plant(seed);
  const bend = (t.random() - 0.5) * 0.05;
  t.wood([0, -0.03, 0], [bend, 0.5, 0], 0.017, 0.012, 6, 0.8);
  t.wood([bend, 0.5, 0], [0, 0.93, bend], 0.012, 0.003, 5, 1);
  const lobes = [];
  for (let k = 0; k < 11; k++) {
    const y = 0.56 + (k / 11) * 0.36;
    const a = k * 2.4 + t.random() * 0.8;
    const out = 0.17 * (1 - ((y - 0.52) / 0.5) ** 2) * (0.6 + t.random() * 0.5);
    const at = [Math.cos(a) * out, y + t.random() * 0.02, Math.sin(a) * out];
    lobes.push({ at, r: 0.07 + t.random() * 0.035, flat: 0.55 });
    t.wood([bend * (1 - y), y - 0.05, 0], at, 0.007, 0.003, 3, 0.8);
  }
  lobes.push({ at: [0, 0.92, 0], r: 0.075, flat: 0.7 });
  crown(t, 'pine', lobes, 110, 0.062, [0, 0.7, 0]);
  return t.geometry();
}

function bush(seed) {
  const t = new Plant(seed);
  const lobes = Array.from({ length: 6 }, (_, k) => { const a = k * 1.05 + t.random(); const out = k ? 0.2 + t.random() * 0.1 : 0; return { at: [Math.cos(a) * out, 0.15 + t.random() * 0.13, Math.sin(a) * out], r: 0.15 + t.random() * 0.06 }; });
  crown(t, 'broad', lobes, 62, 0.095, [0, 0.05, 0]);
  return t.geometry(LOW);
}

function grass(seed) {
  const t = new Plant(seed);
  for (let k = 0; k < 7; k++) {
    const a = t.random() * Math.PI;
    const [x, z] = [(t.random() - 0.5) * 0.45, (t.random() - 0.5) * 0.45];
    const h = 0.13 + t.random() * 0.07;
    t.card('grass', [x, h - 0.01, z], [Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24], [0, h, 0], (p) => ({ n: [x * 0.6, 1, z * 0.6], shade: p[1] > 0.1 ? 1 : 0.45 }));
  }
  return t.geometry(LOW);
}

const GROW = { spruce, pine, broad: broadleaf, birch, bush, grass };

/** One geometry for every number in SPECIES. */
export function growPlants() {
  const out = [];
  for (const [name, numbers] of Object.entries(SPECIES)) numbers.forEach((n, k) => { out[n] = GROW[name](100 + n * 17 + k, k); });
  return out;
}
