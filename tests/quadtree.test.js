import test from 'node:test';
import assert from 'node:assert/strict';
import { Frame } from '../src/core/geo.js';
import { boxDistance, childrenOf, nodeKey, parentOf, selectTiles } from '../src/core/quadtree.js';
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
