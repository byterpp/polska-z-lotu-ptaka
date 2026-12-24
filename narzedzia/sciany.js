// Makes light models with real walls out of the photographed city meshes of GUGiK (OBJ, 5 cm photos).
//
//   node narzedzia/sciany.js narzedzia/arkusze.json folder-with-zips [city]
//   node narzedzia/sciany.js napraw [id]      closes holes in models made before; no sources needed
//
// arkusze.json, the sheets used here: { "Kraków": { lon, lat, sheets: [{ url, crs }] } }, from the index of the service
// https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/WFS/ModeleSiatkowe3D. One sheet of about 200 m has a quarter
// of a million triangles and 8192 px pictures; what comes out has a fifth of that,
// or a tenth or less for what is far, a rough surface for shadows, and pictures in three sizes.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { Frame } from '../src/core/geo.js';
import { plain } from '../src/core/search.js';
import { packMesh, unpackMesh } from '../src/tiles/facades.js';
import { fromPl1992, fromPl2000 } from './pl1992.js';
import { unzip } from './zip.js';

const SHARPEST = 4096; // only for the sheet or two right in front of the camera
const LARGE = 2048;
const SMALL = 768;

/** Positions, texture coordinates and corners of faces by material. Files have 40 MB, so bytes are read by hand. */
export function readObj(b) {
  const position = [];
  const uv = [];
  const parts = new Map();
  let part = null;
  let at = 0;
  const number = () => {
    while (b[at] === 32) at++;
    let [v, scale, minus] = [0, 0, false];
    if (b[at] === 45) { minus = true; at++; }
    for (; ; at++) { const c = b[at]; if (c >= 48 && c <= 57) { v = v * 10 + c - 48; scale *= 10; } else if (c === 46) scale = 1; else break; }
    v /= scale || 1;
    if (b[at] === 101 || b[at] === 69) { at++; const from = at; while (b[at] > 32) at++; v *= 10 ** Number(b.toString('latin1', from, at)); }
    return minus ? -v : v;
  };
  while (at < b.length) {
    const [c, d] = [b[at], b[at + 1]];
    if (c === 118 && d === 32) { at += 2; position.push(number(), number(), number()); } else if (c === 118 && d === 116) { at += 3; uv.push(number(), number()); } else if (c === 102 && d === 32) {
      at += 2;
      const face = [];
      while (b[at] !== 10 && b[at] !== 13 && at < b.length) {
        const v = number();
        let t = 0;
        if (b[at] === 47) { at++; if (b[at] !== 47) t = number(); if (b[at] === 47) { at++; number(); } }
        face.push(v - 1, t - 1);
        while (b[at] === 32) at++;
      }
      for (let i = 4; i < face.length; i += 2) part.push(face[0], face[1], face[i - 2], face[i - 1], face[i], face[i + 1]);
    } else if (c === 117 && d === 115) { // usemtl
      const end = b.indexOf(10, at);
      const name = b.toString('utf8', at + 7, end).trim();
      if (!parts.has(name)) parts.set(name, []);
      part = parts.get(name);
    }
    at = b.indexOf(10, at) + 1;
    if (at === 0) break;
  }
  return { position, uv, parts };
}

/**
 * Simplifies all parts of a sheet as one surface; returns the triangles left of each. One by one, the edges
 * where two pictures meet move apart, and patches of a few metres vanish: dark holes in the walls.
 */
export function simplifyTogether(parts, share, error, weight, flags = ['Prune']) {
  const starts = [];
  let [vertices, corners] = [0, 0];
  for (const p of parts) { starts.push(vertices); vertices += p.position.length / 3; corners += p.index.length; }
  const [position, uv, index] = [new Float32Array(vertices * 3), new Float32Array(vertices * 2), new Uint32Array(corners)];
  let at = 0;
  parts.forEach((p, k) => {
    position.set(p.position, starts[k] * 3);
    uv.set(p.uv, starts[k] * 2);
    for (const i of p.index) index[at++] = i + starts[k];
  });
  const least = Math.min(corners, Math.max(300, Math.floor((corners / 3) * share) * 3));
  const scale = MeshoptSimplifier.getScale(position, 3);
  // Where two pictures meet Permissive has to respect the seam (2 = protect), or a triangle would mix them.
  const owner = new Map();
  const seam = new Set();
  const name = (i) => `${position[i * 3]},${position[i * 3 + 1]},${position[i * 3 + 2]}`;
  if (parts.length > 1) starts.forEach((from, k) => { for (let i = from; i < (starts[k + 1] ?? vertices); i++) { const at = name(i); if ((owner.get(at) ?? k) !== k) seam.add(at); owner.set(at, k); } });
  const lock = Uint8Array.from({ length: vertices }, (_, i) => (seam.size && seam.has(name(i)) ? 2 : 0));
  const left = weight
    ? MeshoptSimplifier.simplifyWithAttributes(index, position, 3, uv, 2, [weight, weight], lock, least, error / scale, flags)[0]
    : MeshoptSimplifier.simplify(index, position, 3, least, error / scale, flags)[0];
  // A triangle never mixes parts: every vertex belongs to one, and collapses go along edges of the same picture.
  const out = parts.map(() => []);
  for (let t = 0; t < left.length; t += 3) {
    let k = parts.length - 1;
    while (left[t] < starts[k]) k--;
    if ([1, 2].some((c) => left[t + c] < starts[k] || left[t + c] >= (starts[k + 1] ?? vertices))) throw new Error('a triangle across two pictures');
    out[k].push(left[t] - starts[k], left[t + 1] - starts[k], left[t + 2] - starts[k]);
  }
  // A part must not be empty: the packer cannot take it.
  return out.map((v) => Uint32Array.from(v.length ? v : [0, 0, 0]));
}

/**
 * Caps for holes up to `most` metres around: fans in one colour of the edge, a little below the surface, so that
 * a patch with another picture lying in the same place stays on top. Returns the part with caps added.
 */
export function capHoles({ position, uv, index }, most = 70, below = 0.12) {
  const ids = new Map();
  const place = new Uint32Array(position.length / 3);
  const at = [];
  for (let i = 0; i < place.length; i++) {
    const key = `${Math.round(position[i * 3] * 50)},${Math.round(position[i * 3 + 1] * 50)},${Math.round(position[i * 3 + 2] * 50)}`;
    if (!ids.has(key)) { ids.set(key, ids.size); at.push(i); }
    place[i] = ids.get(key);
  }
  const edges = new Set();
  const key = (a, b) => a * 67108864 + b;
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) edges.add(key(place[index[t + k]], place[index[t + (k + 1) % 3]]));
  // Edges with a triangle on one side only, walked the way a triangle in the hole would go.
  const next = new Map();
  const slope = new Map();
  const get = (i) => [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]];
  for (let t = 0; t < index.length; t += 3) {
    const [p, q, r] = [0, 1, 2].map((k) => get(index[t + k]));
    const [u, v] = [q.map((c, k) => c - p[k]), r.map((c, k) => c - p[k])];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n);
    for (let k = 0; k < 3; k++) {
      const [i, j] = [index[t + k], index[t + (k + 1) % 3]];
      const [a, b] = [place[i], place[j]];
      if (a === b || edges.has(key(b, a))) continue;
      if (!next.has(b)) next.set(b, []);
      next.get(b).push(a);
      if (l > 0) slope.set(b, n.map((c) => c / l));
    }
  }
  const [positions, uvs, more] = [[], [], []];
  // Holes may touch in a point: a walk that comes back to a place it knows has closed one of them there.
  const loops = [];
  for (const start of next.keys()) {
    const path = [start];
    const step = new Map([[start, 0]]);
    while (path.length) {
      const to = next.get(path.at(-1))?.pop();
      if (to === undefined) { step.delete(path.pop()); continue; }
      if (step.has(to)) {
        const loop = path.splice(step.get(to) + 1);
        for (const i of loop) step.delete(i);
        loops.push([to, ...loop]);
      } else { step.set(to, path.length); path.push(to); }
    }
  }
  for (const loop of loops) {
    const length = loop.reduce((s, i, k) => { const [p, q] = [get(at[i]), get(at[loop[(k + 1) % loop.length]])]; return s + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }, 0);
    if (loop.length < 3 || length >= most) continue;
    // The outline of a loose scrap looks just like a hole, but turns the other way.
    const n = [0, 1, 2].map((k) => loop.reduce((s, i) => s + (slope.get(i)?.[k] ?? 0), 0));
    const l = Math.hypot(...n);
    if (l < loop.length * 0.35) continue;
    const ring = loop.map((i) => get(at[i]));
    const middle = [0, 1, 2].map((k) => ring.reduce((s, p) => s + p[k], 0) / ring.length);
    // Only over what is nearly flat, or the cap would stick out.
    if (ring.some((p) => Math.abs(p.reduce((s, c, k) => s + (c - middle[k]) * n[k], 0) / l) > Math.min(0.8, 0.2 + length / 40))) continue;
    const area = [0, 0, 0];
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; for (let k = 0; k < 3; k++) { const [a, b] = [(k + 1) % 3, (k + 2) % 3]; area[k] += (p[a] - middle[a]) * (q[b] - middle[b]) - (p[b] - middle[b]) * (q[a] - middle[a]); } });
    if (area[0] * n[0] + area[1] * n[1] + area[2] * n[2] <= 0) continue;
    const first = (position.length + positions.length) / 3;
    const colour = at[loop[loop.length >> 1]];
    for (const p of [middle, ...ring]) { positions.push(...p.map((c, k) => c - (n[k] / l) * below)); uvs.push(uv[colour * 2], uv[colour * 2 + 1]); }
    for (let i = 0; i < ring.length; i++) more.push(first, first + 1 + i, first + 1 + (i + 1) % ring.length);
  }
  const join = (Type, a, b) => { const o = new Type(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
  return { position: join(Float32Array, position, positions), uv: join(Float32Array, uv, uvs), index: join(Uint32Array, index, more) };
}

/** What casts the shadow of a sheet: one rough surface without pictures. */
export function shadowOf(parts) {
  const joined = { position: [], uv: [], index: [] };
  for (const { position, index } of parts) { const from = joined.position.length / 3; for (const v of position) joined.position.push(v); for (const i of index) joined.index.push(i + from); }
  const whole = { position: new Float32Array(joined.position), uv: new Float32Array((joined.position.length / 3) * 2), index: new Uint32Array(joined.index) };
  return { ...whole, index: simplifyTogether([whole], 0.02, 0.8, 0, ['Prune', 'Permissive'])[0] };
}

/** Drops vertices without triangles: they look like seams to the simplifier and hold their places. */
export function tidy(part) {
  const next = new Map();
  const index = part.index.map((i) => { if (!next.has(i)) next.set(i, next.size); return next.get(i); });
  const [position, uv] = [new Float32Array(next.size * 3), new Float32Array(next.size * 2)];
  for (const [from, to] of next) { position.set(part.position.subarray(from * 3, from * 3 + 3), to * 3); uv.set(part.uv.subarray(from * 2, from * 2 + 2), to * 2); }
  return { ...part, position, uv, index };
}

const pick = (parts, left) => parts.map((p, k) => tidy({ ...p, index: left[k] }));

/** The light level and the shadow, both made of the fine level. */
export function lighter(near) {
  // Where a picture is cut into thousands of islands nothing gets simpler without Permissive; the large weight
  // of the texture coordinates keeps it from smearing.
  // Models torn along their seams hardly shrink, so these get a larger error.
  const count = (parts) => parts.reduce((s, p) => s + p.length, 0);
  let left;
  for (const error of [0.5, 0.9, 1.4]) {
    left = simplifyTogether(near, 0.05, error, 8, ['Prune', 'Permissive']);
    if (count(left) < count(near.map((p) => p.index)) * 0.25) break;
  }
  const far = pick(near, left);
  return { far, shadow: [shadowOf(near)] };
}

/** Writes the geometry of a sheet: a fine, b light, s shadow. Returns the box and the number of bytes. */
function writeMeshes(folder, key, levels) {
  let bytes = 0;
  let box;
  for (const [letter, parts] of Object.entries(levels)) {
    const mesh = packMesh(parts, MeshoptEncoder);
    const packed = zlib.gzipSync(mesh.buffer, { level: 9 });
    fs.writeFileSync(new URL(`${key}${letter}.bin`, folder), packed);
    bytes += packed.length;
    if (letter === 'a') box = mesh.box;
  }
  return { box: box?.map((v) => Math.round(v * 10) / 10), bytes };
}

/** Repairs models made before: closes holes, makes a lighter light level and shadows. Needs no sources. */
async function repair(folder) {
  const file = new URL('spis.json', folder);
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (list.shadows) return console.log(folder.pathname, 'done before');
  const count = (parts) => parts.reduce((s, p) => s + p.index.length / 3, 0);
  const sum = [0, 0, 0, 0, 0];
  for (const i of list.sheets.keys()) {
    const read = async (letter) => {
      const raw = fs.readFileSync(new URL(`${i}${letter}.bin`, folder));
      const data = raw[0] === 0x1f ? zlib.gunzipSync(raw) : raw;
      const { box, parts } = await unpackMesh(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
      return parts.map((p) => ({ position: Float32Array.from(p.position, (v, n) => box[n % 3] + (v / 65535) * box[3 + (n % 3)]), uv: Float32Array.from(p.uv, (v) => v / 65535), index: p.index }));
    };
    const [old, b] = await Promise.all([read('a'), read('b')]);
    const a = old.map((p) => capHoles(p));
    const { far, shadow } = lighter(a);
    writeMeshes(folder, i, { a, b: far, s: shadow });
    [old, a, b, far, shadow].forEach((p, k) => { sum[k] += count(p); });
  }
  fs.writeFileSync(file, JSON.stringify({ ...list, shadows: true }));
  console.log(folder.pathname.split('/').at(-2), `fine ${sum[0]} -> ${sum[1]}, light ${sum[2]} -> ${sum[3]}, shadow ${sum[4]}`);
}

/** One sheet as parts, one per picture: { position (metres of the frame), uv, index (triangles of the fine level), picture }. */
async function sheet(file, crs, frame, log) {
  const files = new Map([...unzip(file)].map((e) => [path.basename(e.name), e.data]));
  const degrees = /2000/.test(crs) ? fromPl2000 : fromPl1992;
  const pictures = new Map();
  for (const [name, data] of files) if (name.endsWith('.mtl')) for (const [, mtl, map] of data.toString().matchAll(/newmtl\s+(\S+)[\s\S]*?map_Kd\s+(.+?)\s*(?:\n|$)/g)) pictures.set(mtl, path.basename(map.trim()));
  const out = [];
  for (const [name, data] of files) {
    if (!name.endsWith('.obj')) continue;
    const { position, uv, parts } = readObj(data);
    // The grid is straight within a sheet, so three points give the whole transformation.
    const [x0, y0] = [position[0], position[1]];
    const local = (x, y) => { const p = degrees(x, y); return frame.toLocal(p.lon, p.lat); };
    const [o, a, b] = [local(x0, y0), local(x0 + 100, y0), local(x0, y0 + 100)];
    const move = (i) => { const [dx, dy] = [(position[i * 3] - x0) / 100, (position[i * 3 + 1] - y0) / 100]; return [o.x + dx * (a.x - o.x) + dy * (b.x - o.x), position[i * 3 + 2], o.z + dx * (a.z - o.z) + dy * (b.z - o.z)]; };
    for (const [mtl, corners] of parts) {
      const picture = files.get(pictures.get(mtl));
      if (!picture) continue;
      const ids = new Map();
      const [p, t, index] = [[], [], []];
      for (let i = 0; i < corners.length; i += 2) {
        const [v, w] = [corners[i], corners[i + 1]];
        const [tu, tv] = w >= 0 ? [uv[w * 2], uv[w * 2 + 1]] : [0, 0];
        const key = `${v},${Math.round(tu * 16384)},${Math.round(tv * 16384)}`;
        let id = ids.get(key);
        if (id === undefined) { id = ids.size; ids.set(key, id); p.push(...move(v)); t.push(tu, 1 - tv); }
        index.push(id);
      }
      out.push({ position: new Float32Array(p), uv: new Float32Array(t), index: new Uint32Array(index), picture, area: index.length / 3 });
    }
  }
  const near = pick(out, simplifyTogether(out, 0.2, 0.25, 1.2)).map((p) => capHoles(p));
  log.push(`${out.reduce((s, p) => s + p.area, 0)} -> ${near.reduce((s, p) => s + p.index.length / 3, 0)}`);
  return near.map((p, k) => ({ ...out[k], ...p }));
}

/** Makes all files of one sheet. */
async function build(file, crs, frame, out, key) {
  const log = [];
  const parts = await sheet(file, crs, frame, log);
  if (!parts.length) throw new Error(`nothing in ${file}`);
  fs.mkdirSync(out, { recursive: true });
  const { far, shadow } = lighter(parts);
  const made = writeMeshes(out, key, { a: parts, b: far, s: shadow });
  let { bytes } = made;
  const biggest = Math.max(...parts.map((p) => p.area));
  for (const [k, part] of parts.entries()) {
    // Pictures shrink with the share of triangles they cover.
    const share = Math.sqrt(part.area / biggest);
    for (const [size, letter, quality] of [[SHARPEST, 'c', 60], [LARGE, 'a', 62], [SMALL, 'b', 58]]) {
      const side = Math.max(128, 2 ** Math.ceil(Math.log2(size * share) - 0.3));
      const webp = await sharp(part.picture, { limitInputPixels: false }).resize(Math.min(side, size), Math.min(side, size), { fit: 'fill', kernel: 'lanczos3' }).webp({ quality }).toBuffer();
      fs.writeFileSync(new URL(`${key}-${k}${letter}.webp`, out), webp);
      bytes += webp.length;
    }
  }
  return { box: made.box, parts: parts.length, bytes, log: log.join('; ') };
}

if (import.meta.filename === path.resolve(process.argv[1] ?? '')) {
  await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]);
  const [, , list, folder, only, one] = process.argv;
  if (list === 'napraw') {
    const all = new URL('../public/sciany/', import.meta.url);
    for (const id of folder ? [folder] : fs.readdirSync(all)) await repair(new URL(`${id}/`, all));
    process.exit(0);
  }
  const cities = JSON.parse(fs.readFileSync(list, 'utf8'));
  for (const [name, { lon, lat, sheets }] of Object.entries(cities)) {
    if (only && only !== name) continue;
    const id = plain(name).replace(/ /g, '-');
    const frame = new Frame(lon, lat);
    const out = new URL(`../public/sciany/${id}/`, import.meta.url);
    const index = [];
    let bytes = 0;
    const present = sheets.map(({ url, crs }) => ({ file: path.join(folder, url.split('/').pop()), crs })).filter(({ file }) => fs.existsSync(file));
    // Unpacked pictures take a lot of memory, so each sheet has a process of its own, a few at a time.
    if (one !== undefined) {
      const { file, crs } = present[one];
      console.log(JSON.stringify(await build(file, crs, frame, out, one)));
      process.exit(0);
    }
    const results = [];
    const queue = [...present.keys()];
    await Promise.all(Array.from({ length: 5 }, async () => {
      for (let k = queue.shift(); k !== undefined; k = queue.shift()) {
        const { stdout } = await promisify(execFile)(process.execPath, [import.meta.filename, list, folder, name, k], { maxBuffer: 1e8 });
        results[k] = JSON.parse(stdout.trim().split('\n').at(-1));
        console.log(name, `${k + 1}/${present.length}`, results[k].log);
      }
    }));
    for (const r of results) { index.push({ box: r.box, parts: r.parts }); bytes += r.bytes; }
    if (index.length) fs.writeFileSync(new URL('spis.json', out), JSON.stringify({ lon, lat, shadows: true, detail: true, sheets: index }));
    console.log(name, index.length, 'sheets', (bytes / 1e6).toFixed(1), 'MB');
  }
  // What is there, for the page: only centres that have been made.
  const made = [];
  for (const name of Object.keys(cities)) {
    const id = plain(name).replace(/ /g, '-');
    const folder = new URL(`../public/sciany/${id}/`, import.meta.url);
    if (!fs.existsSync(new URL('spis.json', folder))) continue;
    const { lon, lat, sheets } = JSON.parse(fs.readFileSync(new URL('spis.json', folder), 'utf8'));
    const [x0, z0, x1, z1] = [Math.min(...sheets.map((q) => q.box[0])), Math.min(...sheets.map((q) => q.box[2])), Math.max(...sheets.map((q) => q.box[0] + q.box[3])), Math.max(...sheets.map((q) => q.box[2] + q.box[5]))];
    const middle = new Frame(lon, lat).toLonLat((x0 + x1) / 2, (z0 + z1) / 2);
    // The flight stays over the models, so that no guessed house stands in front.
    const radius = Math.round(Math.min(420, Math.max(130, Math.min(x1 - x0, z1 - z0) * 0.42)) / 10) * 10;
    made.push({ id, name, lon: +middle.lon.toFixed(5), lat: +middle.lat.toFixed(5), radius, tint: await tint(folder, sheets.length) });
  }
  fs.writeFileSync(new URL('../src/data/facades.json', import.meta.url), `${JSON.stringify(made, null, 1)}\n`);
}

/** Some photos were taken under a blue sky and look violet in warm light: how much to weaken blue and green. */
async function tint(folder, count) {
  const sum = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const { data } = await sharp(fs.readFileSync(new URL(`${i}-0b.webp`, folder))).resize(48, 48, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let k = 0; k < data.length; k += 3) { const light = data[k] + data[k + 1] + data[k + 2]; if (light > 120 && light < 700) for (let c = 0; c < 3; c++) sum[c] += data[k + c]; }
  }
  // Bytes are not linear light, hence the power.
  const gain = (want, have, low, high) => +Math.min(high, Math.max(low, (want / have) ** 2.2)).toFixed(3);
  const blue = gain(0.95, sum[2] / sum[1], 0.72, 1);
  // Little red without much blue only means many trees.
  return [blue < 0.97 ? gain(1, sum[0] / sum[1], 1, 1.12) : 1, 1, blue];
}
