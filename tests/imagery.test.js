import test from 'node:test';
import assert from 'node:assert/strict';
import { CELLS, applyGain, cellMeans, emptyCells, gainMap, growCells } from '../src/tiles/imagery.js';
import { classify } from '../src/tiles/vectors.js';
import { Memory, Missing, fetchRetry } from '../src/tiles/net.js';
import { SOURCES } from '../src/tiles/sources.js';
import { WorkerPool } from '../src/tiles/pool.js';
import { project } from '../src/core/geo.js';

const paint = (size, f) => { const d = new Uint8ClampedArray(size * size * 4); for (let y = 0, k = 0; y < size; y++) for (let x = 0; x < size; x++, k += 4) d.set([...f(x, y), 255], k); return d; };

test('black areas abroad are recognised, dark forests are not', () => {
  const tile = paint(64, (x) => (x < 32 ? [0, 0, 1] : x % 3 ? [9, 14, 10] : [2, 3, 2]));
  const empty = emptyCells(tile, 64, 8);
  for (let c = 0; c < 64; c++) assert.equal(empty[c], c % 8 < 4 ? 1 : 0);
  assert.equal(growCells(empty, 8)[4], 1, 'one more cell for JPEG blur');
  assert.equal(growCells(empty, 8)[5], 0);
  assert.ok(emptyCells(paint(64, () => [255, 255, 255]), 64, 8).every(Boolean), 'a blank white sheet');
});

test('the photo takes over the colours of the satellite image and keeps its detail', () => {
  const size = 128;
  // Photo: a bluish half in shade, with fine stripes. Satellite: one even colour.
  const photo = paint(size, (x, y) => { const k = (x < 64 ? 0.5 : 1) * (y % 2 ? 1.1 : 0.9); return [80 * k, 90 * k, 100 * k]; });
  const satellite = paint(size, () => [90, 100, 70]);
  const gain = gainMap(cellMeans(satellite, size), cellMeans(photo, size));
  applyGain(photo, size, gain, { px: 0, py: 0, side: CELLS });
  const at = (x, y) => [...photo.slice((y * size + x) * 4, (y * size + x) * 4 + 3)];
  const mean = (x) => { const [a, b] = [at(x, 40), at(x, 41)]; return a.map((v, q) => (v + b[q]) / 2); };
  for (const x of [20, 100]) mean(x).forEach((v, q) => assert.ok(Math.abs(v - [90, 100, 70][q]) < 12, `x ${x} channel ${q}: ${v}`));
  assert.ok(at(100, 41)[0] / at(100, 40)[0] > 1.15, 'stripes survive');
});

test('holes in the photo do not disturb the correction', () => {
  const photo = paint(128, () => [60, 60, 60]);
  for (let k = 3; k < photo.length / 2; k += 4) photo[k] = 0;
  const gain = gainMap(cellMeans(paint(128, () => [90, 90, 90]), 128), cellMeans(photo, 128));
  assert.ok(gain.every((g) => Number.isFinite(g) && g >= 0.6 && g <= 2.6));
});

test('what goes into the water and forest mask', () => {
  assert.equal(classify('water', { class: 'lake' }).color, '#f00');
  assert.equal(classify('water', { class: 'lake', intermittent: 1 }), null);
  assert.equal(classify('landcover', { class: 'wood' }).color, '#0f0');
  assert.equal(classify('landcover', { class: 'grass' }), null);
  assert.equal(classify('waterway', { class: 'river', brunnel: 'tunnel' }), null);
});

test('Czech photos are used only along the border', () => {
  const at = (lon, lat) => { const p = project(lon, lat); return SOURCES.inCzechia(14, Math.floor(p.u * 2 ** 14), Math.floor(p.v * 2 ** 14)); };
  assert.ok(at(15.74, 50.72), 'south of Śnieżka');
  assert.ok(!at(19.93, 49.25), 'the Tatras');
  assert.ok(!at(16.9, 52.4), 'Poznań');
});

test('downloads are repeated, but a missing file is not', async () => {
  let calls = 0;
  const flaky = async () => { if (++calls < 3) throw new TypeError('reset'); return { ok: true, status: 200 }; };
  await fetchRetry('x', { fetcher: flaky, waits: [1, 1, 1] });
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(fetchRetry('x', { fetcher: async () => { calls++; return { ok: false, status: 404 }; }, waits: [1, 1] }), Missing);
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(fetchRetry('x', { fetcher: async () => { calls++; return { ok: false, status: 503 }; }, waits: [1, 1] }));
  assert.equal(calls, 3);
});

test('memory shares downloads, forgets failures and the oldest entries', async () => {
  const memory = new Memory(2);
  let made = 0;
  const make = async () => ++made;
  assert.deepEqual(await Promise.all([memory.get('a', make), memory.get('a', make)]), [1, 1]);
  await memory.get('b', make);
  await memory.get('a', make); // a is fresh again, so b goes first
  await memory.get('c', make);
  assert.equal(await memory.get('a', make), 1);
  assert.equal(await memory.get('b', make), 4);
  await assert.rejects(memory.get('bad', async () => { throw new Error('no'); }));
  assert.equal(await memory.get('bad', async () => 'ok'), 'ok');
});

test('the pool spreads work, returns results and cancels', async () => {
  const sent = [];
  const pool = new WorkerPool(2, () => { const w = { postMessage: (m) => sent.push([w, m]) }; return w; });
  const stop = new AbortController();
  const [a, b, c] = [pool.run({ type: 'x' }), pool.run({ type: 'y' }), pool.run({ type: 'z' }, stop.signal)];
  assert.notEqual(sent[0][0], sent[1][0]);
  sent[0][0].onmessage({ data: { id: sent[0][1].id, result: 42 } });
  sent[1][0].onmessage({ data: { id: sent[1][1].id, error: 'broken' } });
  stop.abort(new Error('cancelled'));
  assert.equal(await a, 42);
  await assert.rejects(b, /broken/);
  await assert.rejects(c, /cancelled/);
  assert.ok(sent.at(-1)[1].cancel);
});
