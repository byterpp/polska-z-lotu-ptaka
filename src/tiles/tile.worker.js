// Builds one tile of the world from raw data: heights, surface, colour, trees and buildings.
import { Frame } from '../core/geo.js';
import { seeded, tileSeed } from '../core/random.js';
import { DEM_SIZE, Grid, decodeTile, subRegion, meshHeights, surfaceTexture } from './heights.js';
import { CELLS, emptyCells, growCells, cellMeans, gainMap, applyGain } from './imagery.js';
import { VECTOR_ZOOM, readVectorTile, paintMask, paintRoads, readLabels } from './vectors.js';
import { SURVEY_ZOOM, unpackSurvey } from './survey.js';
import { Mesh, mapBuildings } from './buildings.js';
import { unpackCity, cityMesh } from './city.js';
import CITIES from '../data/cities.json';
import { plantTrees } from './trees.js';
import { Memory, Missing, fetchRetry } from './net.js';
import { SOURCES } from './sources.js';

const WET = 16;
const DEM_ZOOM = 16;
const SATELLITE_ZOOM = 13;
const PHOTO_FROM = 13; // tiles at least this deep use the aerial photo
const REFERENCE = 12;

const dems = new Memory(40);
const pictures = new Memory(60);
const vectors = new Memory(14);
const references = new Memory(12);
const cities = new Memory(2);
const surveys = new Memory(4);

const running = new Map();

const scratch = new Map();
function context(name, size) {
  if (!scratch.has(name)) scratch.set(name, new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true }));
  const ctx = scratch.get(name);
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

const bitmap = async (url, signal) => createImageBitmap(await (await fetchRetry(url, { signal })).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });

/** Height tile, or the closest coarser one where the detailed survey ends. */
function dem(z, x, y) {
  return dems.get(`${z}/${x}/${y}`, async () => {
    try {
      const image = await bitmap(SOURCES.heights(z, x, y));
      const ctx = context('dem', DEM_SIZE);
      ctx.drawImage(image, 0, 0, DEM_SIZE, DEM_SIZE);
      image.close();
      return { zoom: z, grid: new Grid(decodeTile(ctx.getImageData(0, 0, DEM_SIZE, DEM_SIZE).data), DEM_SIZE) };
    } catch (error) {
      if (!(error instanceof Missing)) throw error;
      if (z <= 6) return { zoom: z, grid: new Grid(new Float32Array(DEM_SIZE * DEM_SIZE), DEM_SIZE) };
      return dem(z - 1, x >> 1, y >> 1);
    }
  });
}

async function heightsFor(z, x, y) {
  const at = subRegion(z, x, y, DEM_ZOOM);
  const { zoom, grid } = await dem(at.zoom, at.x, at.y);
  return { grid, region: subRegion(z, x, y, zoom) };
}

const picture = (url) => pictures.get(url, () => bitmap(url));

async function drawSatellite(ctx, z, x, y) {
  const size = ctx.canvas.width;
  for (let zoom = Math.min(z, SATELLITE_ZOOM); zoom >= 0; zoom--) {
    const r = subRegion(z, x, y, zoom);
    try {
      const image = await picture(SOURCES.satellite(r.zoom, r.x, r.y));
      const k = image.width / DEM_SIZE;
      ctx.drawImage(image, r.px * k, r.py * k, r.side * k, r.side * k, 0, 0, size, size);
      return;
    } catch (error) {
      if (!(error instanceof Missing)) throw error;
    }
  }
}

/** One photo tile with empty cells cut out; Czech photos fill in along the Sudetes. */
async function photoTile(z, x, y) {
  const S = 256;
  const load = async (url) => {
    let image;
    try { image = await picture(url); } catch { return null; }
    const ctx = context('photo', S);
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(image, 0, 0, S, S);
    const data = ctx.getImageData(0, 0, S, S);
    const cell = 8;
    const n = S / cell;
    const empty = emptyCells(data.data, S, cell);
    const holes = empty.some(Boolean);
    if (holes) {
      const grown = growCells(empty, n);
      for (let py = 0, k = 3; py < S; py++) for (let px = 0; px < S; px++, k += 4) if (grown[(py >> 3) * n + (px >> 3)]) data.data[k] = 0;
    }
    return { data, holes };
  };
  const main = await load(SOURCES.photo(z, x, y));
  if (main && !main.holes) return main.data;
  if (!SOURCES.inCzechia(z, x, y)) return main?.data ?? null;
  const other = await load(SOURCES.photoCz(z, x, y));
  if (!main) return other?.data ?? null;
  if (other) for (let k = 0; k < main.data.data.length; k += 4) if (!main.data.data[k + 3] && other.data.data[k + 3]) main.data.data.set(other.data.data.subarray(k, k + 4), k);
  return main.data;
}

/** Photo tiles of the next zoom put together into one 512 px picture with transparent holes. */
async function drawPhoto(name, z, x, y) {
  const parts = await Promise.all([0, 1, 2, 3].map((i) => photoTile(z + 1, x * 2 + (i & 1), y * 2 + (i >> 1))));
  const ctx = context(name, 512);
  ctx.clearRect(0, 0, 512, 512);
  let any = false;
  parts.forEach((part, i) => { if (part) { any = true; ctx.putImageData(part, (i & 1) * 256, (i >> 1) * 256); } });
  return any ? ctx.getImageData(0, 0, 512, 512) : null;
}

/** Colour correction shared by all photo tiles inside one tile of zoom 12. */
function reference(x, y) {
  return references.get(`${x}/${y}`, async () => {
    const photo = await drawPhoto('reference-photo', REFERENCE, x, y);
    if (!photo) return null;
    const means = cellMeans(photo.data, 512);
    const satellite = context('reference-satellite', 512);
    await drawSatellite(satellite, REFERENCE, x, y);
    return gainMap(cellMeans(satellite.getImageData(0, 0, 512, 512).data, 512), means);
  });
}

/** Final colour (RGBA, alpha 255) and the untouched photo, if there is one. */
async function colour(z, x, y) {
  if (z < PHOTO_FROM) {
    const ctx = context(`colour-${z}/${x}/${y}`, 512);
    await drawSatellite(ctx, z, x, y);
    scratch.delete(`colour-${z}/${x}/${y}`);
    return { data: ctx.getImageData(0, 0, 512, 512).data, photo: null };
  }
  const at = subRegion(z, x, y, REFERENCE, CELLS);
  const [photo, gain] = await Promise.all([drawPhoto(`photo-${z}/${x}/${y}`, z, x, y), reference(at.x, at.y)]);
  scratch.delete(`photo-${z}/${x}/${y}`);
  const holes = !photo || photo.data.some((v, k) => (k & 3) === 3 && v === 0);
  let base = null;
  if (holes) {
    const ctx = new OffscreenCanvas(512, 512).getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    await drawSatellite(ctx, z, x, y);
    base = ctx.getImageData(0, 0, 512, 512).data;
    if (!photo) return { data: base, photo: null };
  }
  const data = photo.data.slice();
  if (gain) applyGain(data, 512, gain, at);
  if (base) for (let k = 0; k < data.length; k += 4) if (!photo.data[k + 3]) { data.set(base.subarray(k, k + 3), k); }
  return { data, photo: photo.data };
}

const vectorTile = (z, x, y) => vectors.get(`${z}/${x}/${y}`, async () => {
  try {
    return readVectorTile(await (await fetchRetry(await SOURCES.vector(z, x, y))).arrayBuffer());
  } catch {
    return null; // no map data: the view still works, only without water, trees and names
  }
});

const cityFile = (id, base) => cities.get(id, async () => unpackCity(new Int16Array(await (await fetchRetry(new URL(`budynki/${id}.bin`, base))).arrayBuffer())));

/** The surveyed city that reaches into a tile, with its middle in metres of the tile. */
async function cityFor(frame, box, base) {
  for (const city of CITIES) {
    const at = frame.toLocal(city.lon, city.lat);
    const [x, z] = [at.x - box.x0, at.z - box.z0];
    if (x < -city.radius || z < -city.radius || x > box.size + city.radius || z > box.size + city.radius) continue;
    try {
      return { offset: { x, z }, radius: city.radius, scale: frame.scale / new Frame(city.lon, city.lat).scale, brick: city.brick, buildings: await cityFile(city.id, base) };
    } catch { return null; } // plain map outlines will do
  }
  return null;
}

/** Measured buildings around a tile, in its metres. Missing files (abroad, or none made) mean guessing. */
async function surveyFor(z, x, y, size, base) {
  const shift = z - SURVEY_ZOOM;
  const [tx, ty] = [x >> shift, y >> shift];
  const records = await surveys.get(`${tx}/${ty}`, async () => {
    try {
      const res = await fetchRetry(new URL(`wysokosci/${tx}/${ty}.bin`, base), { waits: [300, 1200] });
      if (/html/.test(res.headers.get('content-type') ?? '')) return []; // a development server answers everything with the page
      let data = await res.arrayBuffer();
      const head = new Uint8Array(data, 0, 2);
      if (head[0] === 0x1f && head[1] === 0x8b) data = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      return unpackSurvey(data);
    } catch { return []; }
  });
  const side = size * 2 ** shift;
  const [ox, oz] = [(x - (tx << shift)) * size, (y - (ty << shift)) * size];
  const margin = 160; // an outline can reach far into the next tile
  const out = [];
  for (const r of records) {
    const [px, pz] = [r.x * side - ox, r.y * side - oz];
    if (px > -margin && pz > -margin && px < size + margin && pz < size + margin) out.push({ ...r, x: px, z: pz });
  }
  return out;
}

async function buildNode({ z, x, y, lon, lat, grid: n, base }) {
  const frame = new Frame(lon, lat);
  const box = frame.tileBox(z, x, y);
  const { size } = box;
  const vz = Math.min(z, VECTOR_ZOOM);
  const shift = z - vz;
  const built = z >= VECTOR_ZOOM && z <= 16;
  const [relief, paint, tile, city, survey] = await Promise.all([heightsFor(z, x, y), colour(z, x, y), vectorTile(vz, x >> shift, y >> shift), built ? cityFor(frame, box, base) : null, built ? surveyFor(z, x, y, size, base) : null]);
  const S = 512;
  const mesh = meshHeights(relief.grid, relief.region, n);
  const surface = surfaceTexture(relief.grid, relief.region, S, size / S);
  const region = subRegion(z, x, y, vz, 1);
  const ctx = context('mask', S);
  paintMask(ctx, tile, region, size);
  const mask = ctx.getImageData(0, 0, S, S).data;
  if (z >= 15) {
    const roads = context('roads', S);
    roads.putImageData(new ImageData(new Uint8ClampedArray(paint.data), S, S), 0, 0);
    paintRoads(roads, tile, region, size);
    paint.data = roads.getImageData(0, 0, S, S).data;
  }
  const albedo = new Uint8Array(paint.data.buffer);
  const wet = new Uint8Array(WET * WET); // squares of the tile with any water
  let pond = 0;
  for (let k = 0; k < mask.length; k += 4) {
    surface[k + 2] = mask[k];
    if (mask[k] > 80) { pond++; wet[Math.floor((k >> 11) / (S / WET)) * WET + Math.floor(((k >> 2) % S) / (S / WET))] = 1; }
    albedo[k + 3] = mask[k + 1];
  }

  let trees = null;
  let buildings = null;
  if (built) {
    const random = seeded(tileSeed(z, x, y));
    const pixel = (px, pz) => (Math.min(S - 1, Math.max(0, Math.floor((pz / size) * S))) * S + Math.min(S - 1, Math.max(0, Math.floor((px / size) * S)))) * 4;
    const ground = (px, pz) => relief.grid.at(relief.region.px + (px / size) * relief.region.side, relief.region.py + (pz / size) * relief.region.side);
    const soft = (px, pz) => {
      // Average of 5 x 5 pixels: one pixel of a crown is mostly noise.
      const sum = [0, 0, 0];
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const k = pixel(px + (a * size) / S, pz + (b * size) / S); for (let q = 0; q < 3; q++) sum[q] += albedo[k + q]; }
      return sum.map((v) => v / 25);
    };
    if (z >= 15) {
      const source = paint.photo ?? albedo;
      trees = plantTrees({
        size, random, ground, spacing: z === 16 ? 5.6 : 9, origin: [x * size, y * size], edges: z === 16,
        takenAt: (a, b) => mask[pixel(a, b) + 2] > 60,
        forestAt: (a, b) => mask[pixel(a, b) + 1] / 255,
        waterAt: (a, b) => mask[pixel(a, b)] / 255,
        photoAt: (a, b) => { const k = pixel(a, b); return [source[k], source[k + 1], source[k + 2]]; },
        colorAt: soft,
      });
    }
    const mesh3d = new Mesh();
    const skip = city && ((a, b) => Math.hypot(a - city.offset.x, b - city.offset.z) < city.radius);
    mapBuildings(mesh3d, tile, { region, size, ground, colorAt: soft, skip, survey, fine: z === 16 });
    if (city) cityMesh(mesh3d, city.buildings, { ...city, size, colorAt: soft, ground, fine: z === 16 });
    buildings = mesh3d.arrays();
  }
  return { wet: pond > 12 ? wet : null, heights: mesh.data, low: mesh.low, high: mesh.high, surface, albedo, trees, buildings };
}

/** Mosaic of height tiles around a point, for shadows, mist and the flight path. */
async function buildRegion({ zoom, count, x, y }) {
  const n = count * DEM_SIZE;
  const data = new Float32Array(n * n);
  await Promise.all(Array.from({ length: count * count }, async (_, i) => {
    const tx = i % count;
    const ty = Math.floor(i / count);
    const { grid, region } = await heightsFor(zoom, x + tx, y + ty);
    const step = region.side / DEM_SIZE;
    for (let j = 0; j < DEM_SIZE; j++) {
      const row = (ty * DEM_SIZE + j) * n + tx * DEM_SIZE;
      if (step === 1) data.set(grid.data.subarray(j * DEM_SIZE, (j + 1) * DEM_SIZE), row);
      else for (let k = 0; k < DEM_SIZE; k++) data[row + k] = grid.at(region.px + (k + 0.5) * step, region.py + (j + 0.5) * step);
    }
  }));
  return { data };
}

async function buildLabels({ tiles, lon, lat }) {
  const frame = new Frame(lon, lat);
  const found = await Promise.all(tiles.map(async ({ z, x, y }) => {
    const tile = await vectorTile(z, x, y);
    const box = frame.tileBox(z, x, y);
    return tile ? readLabels(tile, z >= VECTOR_ZOOM).map(({ u, v, ...rest }) => ({ ...rest, x: box.x0 + u * box.size, z: box.z0 + v * box.size })) : [];
  }));
  return { labels: found.flat() };
}

const JOBS = { node: buildNode, region: buildRegion, labels: buildLabels };

self.onmessage = async ({ data: job }) => {
  if (job.cancel) { running.delete(job.id); return; }
  running.set(job.id, true);
  try {
    const result = await JOBS[job.type](job);
    if (!running.has(job.id)) return;
    const transfer = [];
    const collect = (value) => {
      if (value?.buffer instanceof ArrayBuffer) transfer.push(value.buffer);
      else if (value && typeof value === 'object' && !Array.isArray(value)) Object.values(value).forEach(collect);
    };
    collect(result);
    self.postMessage({ id: job.id, result }, [...new Set(transfer)]);
  } catch (error) {
    self.postMessage({ id: job.id, error: String(error?.message ?? error) });
  } finally {
    running.delete(job.id);
  }
};
