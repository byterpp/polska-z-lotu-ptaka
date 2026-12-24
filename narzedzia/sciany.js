// Makes light models with real walls out of the photographed city meshes of GUGiK (OBJ, 5 cm photos).
//
//   node narzedzia/sciany.js narzedzia/arkusze.json folder-with-zips [city]
//
// arkusze.json, the sheets used here: { "Kraków": { lon, lat, sheets: [{ url, crs }] } }, from the index of the service
// https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/WFS/ModeleSiatkowe3D. One sheet of about 200 m has a quarter
// of a million triangles and 8192 px pictures; what comes out has a fifth of that, or a tenth for what is far, and pictures in two sizes.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { Frame } from '../src/core/geo.js';
import { plain } from '../src/core/search.js';
import { packMesh } from '../src/tiles/facades.js';
import { fromPl1992, fromPl2000 } from './pl1992.js';
import { unzip } from './zip.js';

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

/** One sheet as parts, one per picture: { position (metres of the frame), uv, near and far (triangles), picture }. */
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
      if (!picture || corners.length < 6 * 20) continue;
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
      const triangles = index.length / 3;
      const [positions, uvs, indices] = [new Float32Array(p), new Float32Array(t), new Uint32Array(index)];
      const scale = MeshoptSimplifier.getScale(positions, 3);
      const simplify = (share, error, weight, flags) => MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, uvs, 2, [weight, weight], null, Math.min(triangles, Math.max(100, Math.floor(triangles * share))) * 3, error / scale, flags)[0];
      const near = simplify(0.1, 0.45, 1.2, ['Prune']);
      // Seen from a distance or on a phone. The flag Permissive would halve it again, but it smears the photos.
      const far = simplify(0.035, 1.6, 0.4, ['Prune']);
      out.push({ position: positions, uv: uvs, near, far, picture, area: triangles });
      log.push(`${triangles} -> ${near.length / 3}, ${far.length / 3}`);
    }
  }
  return out;
}

if (import.meta.filename === path.resolve(process.argv[1] ?? '')) {
  await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]);
  const [, , list, folder, only] = process.argv;
  const cities = JSON.parse(fs.readFileSync(list, 'utf8'));
  for (const [name, { lon, lat, sheets }] of Object.entries(cities)) {
    if (only && only !== name) continue;
    const id = plain(name).replace(/ /g, '-');
    const frame = new Frame(lon, lat);
    const out = new URL(`../public/sciany/${id}/`, import.meta.url);
    const index = [];
    let bytes = 0;
    for (const { url, crs } of sheets) {
      const file = path.join(folder, url.split('/').pop());
      if (!fs.existsSync(file)) continue;
      const log = [];
      const parts = await sheet(file, crs, frame, log);
      if (!parts.length) continue;
      fs.mkdirSync(out, { recursive: true });
      const key = `${index.length}`;
      let box;
      for (const [letter, level] of [['b', 'far'], ['a', 'near']]) {
        const mesh = packMesh(parts.map((p) => ({ position: p.position, uv: p.uv, index: p[level] })), MeshoptEncoder);
        const packed = zlib.gzipSync(mesh.buffer, { level: 9 });
        fs.writeFileSync(new URL(`${key}${letter}.bin`, out), packed);
        bytes += packed.length;
        box = mesh.box;
      }
      const biggest = Math.max(...parts.map((p) => p.area));
      for (const [k, part] of parts.entries()) {
        // Pictures shrink with the share of triangles they cover.
        const share = Math.sqrt(part.area / biggest);
        for (const [size, letter, quality] of [[LARGE, 'a', 60], [SMALL, 'b', 58]]) {
          const side = Math.max(128, 2 ** Math.ceil(Math.log2(size * share) - 0.3));
          const webp = await sharp(part.picture, { limitInputPixels: false }).resize(Math.min(side, size), Math.min(side, size), { fit: 'fill', kernel: 'lanczos3' }).webp({ quality }).toBuffer();
          fs.writeFileSync(new URL(`${key}-${k}${letter}.webp`, out), webp);
          bytes += webp.length;
        }
      }
      index.push({ box: box.map((v) => Math.round(v * 10) / 10), parts: parts.length });
      console.log(name, `${index.length}/${sheets.length}`, log.slice(0, 3).join('; '));
    }
    if (index.length) fs.writeFileSync(new URL('spis.json', out), JSON.stringify({ lon, lat, sheets: index }));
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
