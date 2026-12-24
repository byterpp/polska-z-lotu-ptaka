import test from 'node:test';
import assert from 'node:assert/strict';
import { Grid, HeightField, decodeTerrarium, decodeTile, halfField, meshHeights, subRegion, surfaceTexture, valleyFloor } from '../src/tiles/heights.js';
import { ShadowSchedule, shadowHeights, shadowPasses } from '../src/core/shadow.js';
import { seeded } from '../src/core/random.js';

const make = (n, f) => { const d = new Float32Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) d[j * n + i] = f(i + 0.5, j + 0.5); return d; };

test('Terrarium encoding', () => {
  assert.equal(decodeTerrarium(128, 0, 0), 0);
  assert.equal(decodeTerrarium(137, 195, 64), 2499.25); // Rysy
  assert.deepEqual([...decodeTile(new Uint8Array([128, 100, 128, 255, 120, 0, 0, 255]))], [100.5, -5], 'the sea floor is cut off');
});

test('bilinear sampling is exact on a slope, also past the edge samples', () => {
  const grid = new Grid(make(16, (x, y) => 3 * x - 2 * y + 7), 16);
  for (const [x, y] of [[0.5, 0.5], [7.3, 4.9], [0, 0], [16, 16], [15.9, 0.1]]) assert.ok(Math.abs(grid.at(x, y) - (3 * x - 2 * y + 7)) < 1e-4, `${x}, ${y}`);
});

test('neighbouring tiles agree on their common edge', () => {
  // Two halves of one smooth landscape, each knowing nothing about the other.
  const f = (x, y) => 200 * Math.sin(x / 90) + 120 * Math.cos(y / 70);
  const left = new Grid(make(128, f), 128);
  const right = new Grid(make(128, (x, y) => f(x + 128, y)), 128);
  const whole = { px: 0, py: 0, side: 128 };
  const [a, b] = [meshHeights(left, whole, 32), meshHeights(right, whole, 32)];
  for (let j = 0; j <= 32; j++) assert.ok(Math.abs(a.data[j * 33 + 32] - b.data[j * 33]) < 0.05);
});

test('a deeper tile sees the right part of its ancestor', () => {
  assert.deepEqual(subRegion(17, 5, 6, 16), { zoom: 16, x: 2, y: 3, px: 256, py: 0, side: 256 });
  assert.deepEqual(subRegion(12, 5, 6, 16), { zoom: 12, x: 5, y: 6, px: 0, py: 0, side: 512 });
  const last = subRegion(15, 7, 7, 13, 1);
  assert.deepEqual([last.px, last.py, last.side], [0.75, 0.75, 0.25]);
});

test('normals of a known slope', () => {
  // Rises 1 m per metre to the east: the normal leans west by 45 degrees.
  const out = surfaceTexture(new Grid(make(64, (x) => x * 2), 64), { px: 0, py: 0, side: 64 }, 64, 2);
  const k = (30 * 64 + 30) * 4;
  assert.ok(Math.abs((out[k] - 128) / 127 + Math.SQRT1_2) < 0.01);
  assert.equal(out[k + 1], 128);
  assert.equal(out[k + 3], 128, 'an even slope is neither hollow nor ridge');
});

test('gullies are darker and ridges lighter', () => {
  const v = surfaceTexture(new Grid(make(64, (x) => Math.abs(x - 32)), 64), { px: 0, py: 0, side: 64 }, 64, 1);
  const at = (i) => v[(32 * 64 + i) * 4 + 3];
  assert.ok(at(32) < 110, `bottom of the valley ${at(32)}`);
  assert.equal(at(10), 128);
});

test('height field: position, line of sight', () => {
  const field = new HeightField(make(100, (x) => (Math.abs(x - 50) < 3 ? 90 : 10)), 100, -500, -500, 10);
  assert.ok(Math.abs(field.sample(0, 0) - 90) < 1);
  assert.ok(field.contains(499, 0) && !field.contains(499, 0, 20));
  assert.equal(field.sees({ x: -300, y: 40, z: 0 }, { x: 300, y: 40, z: 0 }), false, 'the wall is in the way');
  assert.equal(field.sees({ x: -300, y: 120, z: 0 }, { x: 300, y: 120, z: 0 }), true);
});

test('mist lies on valley floors', () => {
  const field = new HeightField(make(192, (x) => 500 + 400 * Math.abs(Math.sin((x / 192) * Math.PI * 2))), 192, 0, 0, 100);
  const floor = valleyFloor(field, 48, 2);
  assert.ok(Math.max(...floor) < 900, 'below the peaks');
  assert.ok(floor[24 * 48 + 24] < 560, 'near the bottom in a valley');
});

test('doubling finds the same shadow as checking every step', () => {
  const n = 64;
  const random = seeded(3);
  const heights = make(n, (x, y) => 300 * Math.sin(x / 9) * Math.cos(y / 13) + random() * 60);
  for (const [dx, dz, tan] of [[1, 0, 0.05], [0, -1, 0.3], [-1, 1, 0.02]]) {
    const texel = 30;
    const fast = shadowHeights(heights, n, dx, dz, tan, texel);
    for (let j = 0; j < n; j += 3) for (let i = 0; i < n; i += 3) {
      let slow = -Infinity;
      for (let t = 1; t < n; t++) {
        const [a, b] = [i + dx * t, j + dz * t];
        if (a < 0 || b < 0 || a >= n || b >= n) break;
        slow = Math.max(slow, heights[b * n + a] - t * texel * tan);
      }
      assert.ok(slow === fast[j * n + i] || Math.abs(slow - fast[j * n + i]) < 1e-2, `${i}, ${j}: ${slow} and ${fast[j * n + i]}`);
    }
  }
  assert.equal(shadowPasses(2560), 12);
});

test('a field with half the samples covers the same ground', () => {
  const field = new HeightField(make(64, (x, y) => 5 * x + 3 * y), 64, -100, 40, 10);
  const half = halfField(field);
  assert.deepEqual([half.n, half.size, half.x0, half.z0], [32, 640, -100, 40]);
  for (const [x, z] of [[0, 100], [333, 512], [-60, 90]]) assert.ok(Math.abs(half.sample(x, z) - field.sample(x, z)) < 1e-3);
});

test('shadow maps: spread over frames when the sun creeps, at once when it jumps, never shown unfinished', () => {
  const log = [];
  const schedule = new ShadowSchedule(function* (sun) { for (let i = 0; i < 5; i++) { log.push('pass'); yield 10; } log.push(sun.x); }, () => log.push('shown'));
  const take = () => log.splice(0).join(' ');
  const frame = (x) => { schedule.frame({ x, y: 0, z: 0 }, 2e-4, 20); return take(); };
  const all = 'pass pass pass pass pass';
  assert.equal(frame(1), `${all} 1 shown`, 'the first one at once');
  assert.equal(frame(1.0001), '', 'too small a change');
  assert.equal(frame(1.0003), 'pass pass');
  assert.equal(frame(1.0004), 'pass pass');
  assert.equal(frame(1.0005), 'pass 1.0003 shown', 'made for the sun of its first pass');
  assert.equal(frame(1.0006), 'pass pass', 'and the next one starts');
  assert.equal(frame(2), `${all} 2 shown`, 'a jump drops the work in progress');
  schedule.reset();
  assert.equal(frame(2), `${all} 2 shown`);
});
