import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { KIND, packSurvey, unpackSurvey } from '../src/tiles/survey.js';
import { STYLE, chooseStyle, readColor } from '../src/tiles/style.js';
import { corners, insideRing } from '../src/tiles/buildings.js';
import { rectangle } from '../narzedzia/wysokosci.js';
import { unzip } from '../narzedzia/zip.js';

test('a measured building survives packing', () => {
  const records = [
    { x: 0.25, y: 0.75, height: 11.3, rise: 4.2, kind: KIND.gable, half: [12.5, 6.25], turn: Math.PI / 4 },
    { x: 0.999, y: 0.001, height: 62, rise: 0, kind: KIND.tower, half: [4, 4], turn: 0 },
  ];
  const back = unpackSurvey(packSurvey(records).buffer);
  assert.equal(back.length, 2);
  back.forEach((r, i) => {
    const o = records[i];
    for (const k of ['x', 'y']) assert.ok(Math.abs(r[k] - o[k]) < 1 / 65536);
    assert.ok(Math.abs(r.height - o.height) < 0.051);
    assert.ok(Math.abs(r.rise - o.rise) < 0.11);
    assert.equal(r.kind, o.kind);
    assert.deepEqual(r.half, o.half);
    assert.ok(Math.abs(r.turn - o.turn) < Math.PI / 256);
  });
});

test('the smallest rectangle around an outline is found at any angle', () => {
  for (const turn of [0, 0.4, 1.2, 2.6]) {
    const ring = corners({ x: 100, z: 50, half: [14, 6], turn });
    const r = rectangle(ring.flatMap(([x, z]) => [x, z, 0]));
    assert.ok(Math.abs(r.half[0] - 14) < 0.01 && Math.abs(r.half[1] - 6) < 0.01, `${turn}: ${r.half}`);
  }
});

test('corners lie around the middle of a building', () => {
  const ring = corners({ x: 5, z: -3, half: [10, 4], turn: 0.7 });
  assert.equal(ring.length, 4);
  assert.ok(insideRing(ring, 5, -3));
  assert.ok(!insideRing(ring, 5, 20));
});

test('walls follow the shape of a building', () => {
  const style = (b) => chooseStyle({ half: [10, 8], pitched: true, seed: 0.5, area: 160, height: 6, ...b }).style;
  assert.equal(style({}), STYLE.house);
  assert.equal(style({ height: 33, area: 600, pitched: false }), STYLE.panel);
  assert.equal(style({ height: 15, half: [40, 6], area: 480, pitched: false }), STYLE.panel);
  assert.equal(style({ height: 13, area: 300 }), STYLE.tenement);
  assert.equal(style({ height: 8, area: 3000, pitched: false }), STYLE.hall);
  assert.equal(style({ height: 24, area: 2600, half: [32, 20] }), STYLE.public);
  assert.equal(style({ height: 20, area: 1500, half: [25, 15], pitched: false }), STYLE.office);
  assert.equal(style({ height: 18, area: 900, tower: true, around: 0.9 }), STYLE.church);
  assert.equal(style({ height: 18, area: 900, tower: true, brick: true }), STYLE.brick);
  assert.equal(style({ height: 28, area: 1200, color: [170, 60, 50] }), STYLE.brick);
});

test('a colour written in the map wins over a guess', () => {
  assert.deepEqual(readColor('#d9c7a0'), [217, 199, 160]);
  assert.deepEqual(readColor('#fff'), [255, 255, 255]);
  const [r, g, b] = readColor('#ff0000');
  assert.ok(r > g && r > b && r < 220 && g > 30, `muted: ${[r, g, b]}`);
  assert.equal(readColor('nonsense'), null);
  const [x, y, z] = chooseStyle({ height: 6, area: 100, half: [5, 5], pitched: true, seed: 0.1, color: [90, 140, 220] }).color;
  assert.ok(x < y && y < z && z - x < 0.25 * z, `the hue stays, but as dull as real plaster: ${[x, y, z]}`);
});

test('files are read from a ZIP archive', () => {
  // One stored and one deflated entry, written by hand.
  const entries = [['a.txt', Buffer.from('raz'), 0], ['b/c.txt', Buffer.from('dwa'.repeat(50)), 8]];
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, data, method] of entries) {
    const body = method ? zlib.deflateRawSync(data) : data;
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(at, 42);
    locals.push(l, Buffer.from(name), body);
    central.push(c, Buffer.from(name));
    at += 30 + name.length + body.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(at, 16);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zip-')), 'x.zip');
  fs.writeFileSync(file, Buffer.concat([...locals, ...central, end]));
  const all = [...unzip(file)];
  assert.deepEqual(all.map((e) => [e.name, e.data.toString()]), [['a.txt', 'raz'], ['b/c.txt', 'dwa'.repeat(50)]]);
  assert.deepEqual([...unzip(file, (n) => n.startsWith('b/'))].map((e) => e.name), ['b/c.txt']);
  fs.rmSync(path.dirname(file), { recursive: true });
});
