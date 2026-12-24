import test from 'node:test';
import assert from 'node:assert/strict';
import { Frame } from '../src/core/geo.js';
import { Ranges, affordable, boxDistance, chooseEvicted, childrenOf, nodeKey, parentOf, selectTiles } from '../src/core/quadtree.js';
import { seeded } from '../src/core/random.js';

const frame = new Frame(19.934, 49.251);
const base = { frame, pixelsPerRadian: 1000, range: 60000, heights: () => [800, 2000], isVisible: () => true };
const contains = (n, x, z) => x >= n.box.x0 && z >= n.box.z0 && x < n.box.x0 + n.box.size && z < n.box.z0 + n.box.size;

test('children and parents fit together', () => {
  for (const c of childrenOf({ z: 9, x: 283, y: 175 })) assert.deepEqual(parentOf(c), { z: 9, x: 283, y: 175 });
  assert.equal(new Set(childrenOf({ z: 9, x: 283, y: 175 }).map((c) => nodeKey(c.z, c.x, c.y))).size, 4);
});

test('distance to a box is zero inside and Euclidean outside', () => {
  const box = { x0: 0, z0: 0, size: 100 };
  assert.equal(boxDistance({ x: 50, y: 5, z: 50 }, box, 0, 10), 0);
  assert.equal(boxDistance({ x: 103, y: 14, z: 50 }, box, 0, 10), 5);
});

test('every point in range is covered exactly once, finer near the camera', () => {
  const eye = { x: 300, y: 1700, z: -200 };
  const { draw, want } = selectTiles({ ...base, eye, isReady: () => true });
  assert.equal(want.length, 0);
  const random = seeded(1);
  for (let i = 0; i < 400; i++) {
    const a = random() * Math.PI * 2;
    const r = random() ** 2 * 55000;
    const [x, z] = [eye.x + Math.cos(a) * r, eye.z + Math.sin(a) * r];
    assert.equal(draw.filter((n) => contains(n, x, z)).length, 1, `point ${x}, ${z}`);
  }
  const under = draw.find((n) => contains(n, eye.x, eye.z));
  const far = draw.find((n) => contains(n, eye.x + 50000, eye.z));
  assert.ok(under.z >= 16, `under the camera: zoom ${under.z}`);
  assert.ok(far.z <= 11, `far away: zoom ${far.z}`);
});

test('there are no holes while tiles are still loading', () => {
  // Pretend that a random two thirds of tiles have arrived; roots always first.
  const random = seeded(5);
  const known = new Map();
  const isReady = (key) => { if (!known.has(key)) known.set(key, key.startsWith('8/') || random() < 0.66); return known.get(key); };
  const eye = { x: 0, y: 1500, z: 0 };
  const { draw, want } = selectTiles({ ...base, eye, isReady });
  assert.ok(draw.every((n) => isReady(n.key)), 'draws only what is ready');
  assert.ok(want.length > 0 && want.every((n) => !isReady(n.key)));
  for (let i = 0; i < 300; i++) {
    const [x, z] = [(random() - 0.5) * 70000, (random() - 0.5) * 70000];
    assert.equal(draw.filter((n) => contains(n, x, z)).length, 1);
  }
});

test('a tile that came before its parent is kept, not loaded again', () => {
  const eye = { x: 0, y: 1500, z: 0 };
  const all = selectTiles({ ...base, eye, isReady: () => true });
  const deep = all.draw.find((n) => n.z >= 15);
  // Everything is here except its parent.
  const parent = parentOf(deep);
  const { used, want } = selectTiles({ ...base, eye, isReady: (key) => key !== nodeKey(parent.z, parent.x, parent.y) });
  assert.ok(used.has(deep.key));
  assert.deepEqual(want.map((n) => n.key), [nodeKey(parent.z, parent.x, parent.y)]);
});

test('asks for the most useful tiles first', () => {
  const eye = { x: 0, y: 1200, z: 0 };
  const first = selectTiles({ ...base, eye, isReady: () => false });
  assert.equal(first.want[0].z, 8, 'begins with the coarsest');
  assert.ok(first.want.some((n) => n.z >= 15), 'but orders the fine ones at the same time');
  assert.equal(first.draw.length, 0);
  const isVisible = (box) => box.x0 + box.size > 0; // looking east
  const { want } = selectTiles({ ...base, eye, isVisible, isReady: (key) => Number(key.split('/')[0]) <= 12 });
  const top = want.slice(0, 5).map((n) => frame.tileBox(n.z, n.x, n.y));
  assert.ok(top.every(isVisible), 'what is behind the camera waits');
  for (let i = 1; i < want.length; i++) assert.ok(want[i - 1].priority >= want[i].priority);
});

test('the cache holds its limit while the camera turns, and settles without loading in circles', () => {
  const limit = 150;
  const eye = { x: 0, y: 1500, z: 0 };
  const tiles = new Map();
  // Finer tiles know better how high their ground is, and what is in view depends on it.
  const ranges = new Ranges();
  let now = 0;
  let loads = 0;
  const step = (heading) => {
    now++;
    // In view: within 35 degrees of the heading, or right here.
    const isVisible = (box, low, high) => {
      const [x, z] = [box.x0 + box.size / 2, box.z0 + box.size / 2];
      const d = Math.hypot(x, z);
      return d < box.size || Math.abs(((Math.atan2(z, x) - heading + 9.4248) % 6.2832) - 3.1416) < 0.5 + (high - low) / 8000 + Math.atan(box.size / d);
    };
    const { draw, want, used, spare } = selectTiles({ ...base, tilePixels: 900, eye, isVisible, isReady: (key) => tiles.has(key), heights: (n) => ranges.of(n) });
    const kept = [...used].filter((key) => tiles.has(key)).length;
    const next = affordable(want, limit, kept).slice(0, 12);
    for (const key of used) if (tiles.has(key)) tiles.get(key).lastUsed = now;
    for (const { key } of next) { tiles.set(key, { key, lastUsed: 0 }); ranges.set(key, 800, 800 + 2000 / Number(key.split('/')[0]) ** 0.5 + (key.length % 3) * 300); loads++; }
    for (const t of chooseEvicted([...tiles.values()], limit, new Set([...used, ...next.map((n) => n.key)]), spare)) {
      assert.ok(!draw.some((n) => n.key === t.key), 'nothing on screen is thrown out');
      tiles.delete(t.key);
    }
    return { missing: want.filter((n) => n.visible).length };
  };
  for (let i = 0; i < 100; i++) step(0);
  assert.ok(tiles.size <= limit && tiles.size > limit * 0.8, `${tiles.size} tiles`);
  loads = 0;
  for (let i = 0; i < 50; i++) assert.equal(step(0).missing, 0);
  assert.equal(loads, 0, 'a still camera loads nothing more');
  for (let i = 0; i < 300; i++) { step(i / 50); assert.ok(tiles.size <= limit, `${tiles.size} tiles`); }
  for (let i = 0; i < 60; i++) step(6);
  assert.equal(step(6).missing, 0);
  loads = 0;
  step(6);
  assert.equal(loads, 0);
});

test('thrown out first: old tiles, then spare ones of little weight, never those in view', () => {
  const tiles = [['old', 1], ['older', 0], ['view', 9], ['light', 9], ['heavy', 9], ['held', 0]].map(([key, lastUsed]) => ({ key, lastUsed }));
  const used = new Set(['view', 'light', 'heavy']);
  const spare = new Map([['light', 1], ['heavy', 5]]);
  const out = (limit) => chooseEvicted(tiles, limit, used, spare, (t) => t.key === 'held').map((t) => t.key);
  assert.deepEqual(out(6), []);
  assert.deepEqual(out(5), ['older']);
  assert.deepEqual(out(3), ['older', 'old', 'light']);
  assert.deepEqual(out(0), ['older', 'old', 'light', 'heavy']);
});
