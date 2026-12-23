// Draws the map of Poland for choosing a place, coloured like a school atlas, from the same heights
// the flight uses. Saves public/polska.webp and the frame of the picture in src/data/map.json.
//
//   node narzedzia/mapa.js
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { project } from '../src/core/geo.js';
import { decodeTile, Grid } from '../src/tiles/heights.js';
import { SOURCES } from '../src/tiles/sources.js';

const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson';
const ZOOM = 7;
const WIDTH = 1400;
const [a, b] = [project(13.95, 54.98), project(24.35, 48.92)];
const scale = WIDTH / (b.u - a.u);
const HEIGHT = Math.round((b.v - a.v) * scale);

const json = async (name) => (await fetch(`${NE}/${name}.geojson`)).json();
const [countries, rivers, riversEurope, lakes] = await Promise.all(['ne_10m_admin_0_countries', 'ne_10m_rivers_lake_centerlines', 'ne_10m_rivers_europe', 'ne_10m_lakes'].map(json));
const lines = (g) => (g.type.startsWith('Multi') ? g.coordinates : [g.coordinates]);
const toPath = (points, close) => points.map(([lon, lat], i) => { const p = project(lon, lat); return `${i ? 'L' : 'M'}${((p.u - a.u) * scale).toFixed(1)} ${((p.v - a.v) * scale).toFixed(1)}`; }).join('') + (close ? 'Z' : '');
const outline = toPath(lines(countries.features.find((f) => f.properties.ADM0_A3 === 'POL').geometry)[0][0] ?? [], true);

// Heights of the whole country in one grid.
const n = 2 ** ZOOM;
const [x0, y0, x1, y1] = [Math.floor(a.u * n), Math.floor(a.v * n), Math.floor(b.u * n), Math.floor(b.v * n)];
const side = Math.max(x1 - x0, y1 - y0) + 1;
const big = new Float32Array((side * 512) ** 2);
await Promise.all(Array.from({ length: side * side }, async (_, i) => {
  const [tx, ty] = [i % side, Math.floor(i / side)];
  const res = await fetch(SOURCES.heights(ZOOM, x0 + tx, y0 + ty));
  const { data } = await sharp(Buffer.from(await res.arrayBuffer())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const tile = decodeTile(data);
  for (let j = 0; j < 512; j++) big.set(tile.subarray(j * 512, (j + 1) * 512), (ty * 512 + j) * side * 512 + tx * 512);
}));
const grid = new Grid(big, side * 512);
const heightAt = (px, py) => grid.at(((a.u + px / scale) * n - x0) * 512, ((a.v + py / scale) * n - y0) * 512);

const COLORS = [[-5, 128, 170, 140], [60, 158, 192, 142], [130, 189, 209, 150], [200, 222, 221, 160], [300, 236, 213, 146], [500, 224, 180, 116], [800, 203, 143, 88], [1200, 172, 107, 66], [1700, 134, 77, 50], [2500, 104, 58, 42]];
const tint = (h) => {
  const i = Math.max(1, COLORS.findIndex((c) => c[0] > h) === -1 ? COLORS.length - 1 : COLORS.findIndex((c) => c[0] > h));
  const [p, q] = [COLORS[i - 1], COLORS[i]];
  const t = Math.min(1, Math.max(0, (h - p[0]) / (q[0] - p[0])));
  return [1, 2, 3].map((k) => p[k] + (q[k] - p[k]) * t);
};
const pixels = Buffer.alloc(WIDTH * HEIGHT * 4);
for (let y = 0, k = 0; y < HEIGHT; y++) {
  for (let x = 0; x < WIDTH; x++, k += 4) {
    const h = heightAt(x, y);
    const dx = (heightAt(x + 1, y) - heightAt(x - 1, y)) / 90;
    const dy = (heightAt(x, y + 1) - heightAt(x, y - 1)) / 90;
    const light = 1 + Math.max(-0.42, Math.min(0.34, (dx + dy) * -0.62));
    const c = tint(h);
    for (let q = 0; q < 3; q++) pixels[k + q] = Math.max(0, Math.min(255, c[q] * light));
    pixels[k + 3] = 255;
  }
}
const inFrame = (f) => f.geometry && lines(f.geometry).flat(f.geometry.type.includes('Polygon') ? 2 : 1).some(([lon, lat]) => lon > 14 && lon < 24.3 && lat > 48.9 && lat < 55);
const water = [
  ...[...rivers.features, ...riversEurope.features].filter(inFrame).map((f) => `<path d="${lines(f.geometry).map((l) => toPath(l)).join('')}" fill="none" stroke="#4f8fb0" stroke-width="${f.properties.scalerank <= 5 ? 3 : 1.8}" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>`),
  ...lakes.features.filter(inFrame).map((f) => `<path d="${lines(f.geometry).flat().map((l) => toPath(l, true)).join('')}" fill="#5b9bbd"/>`),
].join('');
const svg = (body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${body}</svg>`);
const land = await sharp(pixels, { raw: { width: WIDTH, height: HEIGHT, channels: 4 } })
  .composite([{ input: svg(water) }, { input: svg(`<path d="${outline}" fill="#fff"/>`), blend: 'dest-in' }]).png().toBuffer();
await sharp(land).composite([{ input: svg(`<path d="${outline}" fill="none" stroke="#5c4632" stroke-width="3.5" stroke-linejoin="round"/>`) }])
  .webp({ quality: 82, alphaQuality: 90 }).toFile(new URL('../public/polska.webp', import.meta.url).pathname.slice(1));
await fs.writeFile(new URL('../src/data/map.json', import.meta.url), `${JSON.stringify({ u0: a.u, v0: a.v, u1: b.u, v1: b.v, ratio: Number((WIDTH / HEIGHT).toFixed(4)) })}\n`);
console.log(WIDTH, HEIGHT, (await fs.stat(new URL('../public/polska.webp', import.meta.url))).size, 'bytes');
