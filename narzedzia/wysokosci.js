// Measures every building in Poland and writes public/wysokosci/{x}/{y}.bin (see src/tiles/survey.js).
//
//   node narzedzia/wysokosci.js folder        folder with packages of counties: 1465_lod2.zip, 0221_lod1.zip, ...
//
// Packages: https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/1465_gml.zip (LOD2, real roofs, 236 counties)
//           https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/lod1/0221_gml.zip (LOD1, blocks, all 380)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { project } from '../src/core/geo.js';
import { KIND, SURVEY_ZOOM, packSurvey } from '../src/tiles/survey.js';
import { fromPl1992 } from './pl1992.js';
import { unzip } from './zip.js';

const N = 2 ** SURVEY_ZOOM;

/** Numbers of one polygon as flat x, y, z; works on bytes, because the texts are a hundred gigabytes. */
function coordinates(b, from, to) {
  const out = [];
  let at = from;
  while ((at = b.indexOf('<gml:pos', at)) !== -1 && at < to) {
    at = b.indexOf(62, at) + 1; // '>'
    let number = 0;
    let scale = 0;
    let minus = false;
    let inside = false;
    for (; ; at++) {
      const c = b[at];
      if (c >= 48 && c <= 57) { number = number * 10 + c - 48; scale *= 10; inside = true; } else if (c === 46) scale = 1; else if (c === 45) minus = true; else {
        if (inside) out.push((minus ? -number : number) / (scale || 1));
        number = 0; scale = 0; minus = false; inside = false;
        if (c === 60) break;
      }
    }
  }
  return out;
}

const range = (v, k) => { let [low, high] = [Infinity, -Infinity]; for (let i = k; i < v.length; i += 3) { if (v[i] < low) low = v[i]; if (v[i] > high) high = v[i]; } return [low, high]; };

/** Normal times twice the area (Newell). */
function normal(v) {
  const n = [0, 0, 0];
  for (let i = 0, j = v.length - 3; i < v.length; j = i, i += 3) {
    n[0] += (v[j + 1] - v[i + 1]) * (v[j + 2] + v[i + 2]);
    n[1] += (v[j + 2] - v[i + 2]) * (v[j] + v[i]);
    n[2] += (v[j] - v[i]) * (v[j + 1] + v[i + 1]);
  }
  return n;
}

/** Smallest rectangle around points: middle, half sides (longer first) and direction of the longer one. */
export function rectangle(v) {
  let best = null;
  for (let i = 0, j = v.length - 3; i < v.length; j = i, i += 3) {
    const [dx, dy] = [v[i] - v[j], v[i + 1] - v[j + 1]];
    const length = Math.hypot(dx, dy);
    if (length < 0.5) continue;
    const [c, s] = [dx / length, dy / length];
    let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < v.length; k += 3) {
      const [a, b] = [v[k] * c + v[k + 1] * s, v[k + 1] * c - v[k] * s];
      if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b;
    }
    const area = (a1 - a0) * (b1 - b0);
    if (best && area >= best.area) continue;
    const [ma, mb] = [(a0 + a1) / 2, (b0 + b1) / 2];
    best = { area, middle: [ma * c - mb * s, ma * s + mb * c], half: [(a1 - a0) / 2, (b1 - b0) / 2], turn: Math.atan2(s, c) };
  }
  if (best && best.half[0] < best.half[1]) { best.half.reverse(); best.turn += Math.PI / 2; }
  return best;
}

/** Records for one building: itself, then its towers. Coordinates still in the Polish grid. */
export function measure(b, from, to) {
  const roofs = [];
  let ground = null;
  for (let at = from; (at = b.indexOf('<bldg:RoofSurface', at)) !== -1 && at < to;) {
    const end = b.indexOf('</bldg:RoofSurface', at);
    const v = coordinates(b, at, end);
    if (v.length >= 9) roofs.push(v);
    at = end;
  }
  if (!roofs.length) {
    const v = coordinates(b, from, to);
    if (v.length < 9) return [];
    const [low, high] = range(v, 2);
    const outline = [];
    for (let i = 0; i < v.length; i += 3) if (v[i + 2] < low + 0.05) outline.push(v[i], v[i + 1], v[i + 2]);
    const box = rectangle(outline);
    return box && box.area > 10 && high - low > 1 ? [{ ...box, height: high - low, rise: 0, kind: KIND.block }] : [];
  }
  const g = b.indexOf('<bldg:GroundSurface', from);
  if (g !== -1 && g < to) ground = coordinates(b, g, b.indexOf('</bldg:GroundSurface', g));
  if (!ground || ground.length < 9) ground = roofs.flat();
  const box = rectangle(ground);
  if (!box || box.area < 10) return [];
  const base = range(ground, 2)[0];
  const parts = roofs.map((v) => { const n = normal(v); const [low, high] = range(v, 2); return { v, n, low, high, area: Math.abs(n[2]) / 2 }; }).filter((p) => p.area > 0.3);
  const total = parts.reduce((s, p) => s + p.area, 0);
  if (!total) return [];
  const share = (key, q) => { let sum = 0; for (const p of [...parts].sort((a, c) => a[key] - c[key])) if ((sum += p.area) >= total * q) return p[key]; return parts[0][key]; };
  const main = share('high', 0.6);
  const isTower = (p) => p.low > main + 1 && p.high > main + Math.max(5, (main - base) * 0.3);
  const body = parts.filter((p) => !isTower(p));
  const all = body.reduce((s, p) => s + p.area, 0) || total;
  const ridge = Math.max(...body.filter((p) => p.area > all * 0.04).map((p) => p.high), share('low', 0.35));
  const eaves = Math.min(share('low', 0.35), ridge);
  // Roof planes slope across the ridge: average the slope direction as an axis.
  let [c2, s2, sloped] = [0, 0, 0];
  for (const p of body) { const f = Math.hypot(p.n[0], p.n[1]); if (f < Math.abs(p.n[2]) * 0.12) continue; const a = 2 * Math.atan2(p.n[1], p.n[0]); c2 += Math.cos(a) * p.area; s2 += Math.sin(a) * p.area; sloped += p.area; }
  const t = b.indexOf('<bldg:roofType>', from);
  const code = t !== -1 && t < to ? b.toString('latin1', t + 15, t + 19) : '';
  const across = Math.abs(Math.cos(Math.atan2(s2, c2) / 2 - box.turn)) > 0.7; // slopes along the long side: ridge across
  const oneAxis = Math.hypot(c2, s2) > sloped * 0.8;
  let kind = KIND.mixed;
  if (ridge - eaves < 1 || sloped < all * 0.3) kind = KIND.flat;
  else if (code === '1040' || code === '1050' || code === '1070') kind = KIND.hip;
  else if (code === '1030' || oneAxis) kind = across ? KIND.gableAcross : KIND.gable;
  const height = kind === KIND.flat ? share('high', 0.5) - base : eaves - base;
  const out = height > 1 ? [{ ...box, height, rise: kind === KIND.flat ? 0 : ridge - eaves, kind }] : [];
  // Towers: neighbouring high parts form one.
  const groups = [];
  for (const p of parts.filter(isTower)) {
    const [x, y] = [range(p.v, 0), range(p.v, 1)].map(([a, c]) => (a + c) / 2);
    const near = groups.find((q) => Math.hypot(q.x - x, q.y - y) < 7);
    if (near) near.parts.push(p); else groups.push({ x, y, parts: [p] });
  }
  for (const { parts: q } of groups.slice(0, 6)) {
    const r = rectangle(q.flatMap((p) => p.v));
    if (!r || r.area < 4 || r.half[0] > 14) continue;
    const [low, high] = [Math.min(...q.map((p) => p.low)), Math.max(...q.map((p) => p.high))];
    out.push({ ...r, height: low - base, rise: Math.min(51, high - low), kind: KIND.tower });
  }
  return out;
}

/** Position in shares of the world map, and direction of the long side with x to the east and y to the south. */
function place(r) {
  const at = (x, y) => { const p = fromPl1992(x, y); return project(p.lon, p.lat); };
  const p = at(...r.middle);
  const q = at(r.middle[0] + Math.cos(r.turn) * 50, r.middle[1] + Math.sin(r.turn) * 50);
  return { u: p.u, v: p.v, turn: Math.atan2(q.v - p.v, q.u - p.u) };
}

function county(file) {
  const tiles = new Map();
  let count = 0;
  for (const { data: b } of unzip(file, (n) => n.endsWith('.gml'))) {
    for (let at = 0; (at = b.indexOf('<bldg:Building ', at)) !== -1;) {
      const end = b.indexOf('</bldg:Building>', at);
      if (end === -1) break;
      for (const r of measure(b, at, end)) {
        const { u, v, turn } = place(r);
        const [x, y] = [u * N, v * N];
        const key = `${Math.floor(x)}/${Math.floor(y)}`;
        if (!tiles.has(key)) tiles.set(key, []);
        tiles.get(key).push({ x: x % 1, y: y % 1, height: r.height, rise: r.rise, kind: r.kind, half: r.half, turn });
        count++;
      }
      at = end;
    }
  }
  return { count, tiles: [...tiles].map(([key, list]) => [key, packSurvey(list)]) };
}

if (!isMainThread) parentPort.on('message', (file) => { try { parentPort.postMessage({ file, ...county(file) }); } catch (error) { parentPort.postMessage({ file, error: String(error.stack) }); } });
else if (import.meta.filename === path.resolve(process.argv[1] ?? '')) {
  const { unpackSurvey } = await import('../src/tiles/survey.js');
  const folder = process.argv[2];
  const only = process.argv[3]?.split(',');
  const jobs = fs.readdirSync(folder).filter((f) => f.endsWith('.zip') && (!only || only.includes(f.slice(0, 4)))).map((f) => path.join(folder, f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  const all = new Map();
  let [done, total] = [0, 0];
  const start = Date.now();
  const n = jobs.length;
  await Promise.all(Array.from({ length: Math.min(n, Math.max(2, os.cpus().length - 4)) }, () => new Promise((finish) => {
    const w = new Worker(new URL(import.meta.url));
    const next = () => { const f = jobs.shift(); if (f) w.postMessage(f); else w.terminate().then(finish); };
    w.on('message', ({ file, error, count, tiles }) => {
      if (error) console.log('ERROR', path.basename(file), error);
      else { total += count; for (const [key, data] of tiles) { if (!all.has(key)) all.set(key, []); all.get(key).push(data); } }
      if (++done % 40 === 0 || done === n) console.log(done, '/', n, total, 'records', Math.round((Date.now() - start) / 1000), 's');
      next();
    });
    next();
  })));
  const out = new URL('../public/wysokosci/', import.meta.url);
  let bytes = 0;
  const kinds = {};
  for (const [key, parts] of all) {
    const list = parts.flatMap((p) => unpackSurvey(p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength)));
    // Neighbours side by side pack better.
    list.sort((a, b) => Math.floor(a.x * 64) - Math.floor(b.x * 64) || a.y - b.y);
    for (const r of list) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
    const packed = zlib.gzipSync(packSurvey(list), { level: 9 });
    const file = new URL(`${key}.bin`, out);
    fs.mkdirSync(new URL('.', file), { recursive: true });
    fs.writeFileSync(file, packed);
    bytes += packed.length;
  }
  console.log(all.size, 'files', (bytes / 1e6).toFixed(1), 'MB', JSON.stringify(kinds));
}
