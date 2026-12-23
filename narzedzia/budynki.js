// Packs the national 3D building models (GUGiK, CityGML) into small files for the cities on the list.
//
// OpenStreetMap knows the outlines, but often not the heights: Malbork castle would be 5 m tall.
// Download the packages of the counties and unpack each into a folder named after the city:
//   https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/1261_gml.zip        krakow     (LOD2: real roofs)
//   https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/1661_gml.zip        opole      (LOD2)
//   https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/1606_gml.zip        namyslow   (LOD2)
//   https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/0614_gml.zip        kazimierz  (LOD2)
//   https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/lod1/2209_gml.zip   malbork    (LOD1: blocks)
//   https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/lod1/2261_gml.zip   gdansk     (LOD1)
//
//   node narzedzia/budynki.js folder [city]
import fs from 'node:fs/promises';
import path from 'node:path';
import { Frame } from '../src/core/geo.js';
import { PLACES } from '../src/core/places.js';
import { packCity } from '../src/tiles/city.js';
import { fromPl1992 } from './pl1992.js';

// Walls of these are brick: [lon, lat, radius in metres].
const BRICK = {
  malbork: [[19.0275, 54.0402, 190]],
  gdansk: [[18.6531, 54.34985, 52], [18.6529, 54.3487, 45], [18.6466, 54.3523, 60], [18.6497, 54.3547, 60]],
  opole: [[17.9190, 50.6712, 40], [17.9232, 50.6672, 34], [17.9181, 50.6693, 14]],
  namyslow: [[17.7199, 51.0759, 45], [17.7164, 51.0757, 16], [17.7131, 51.0775, 40]],
  krakow: [[19.9391, 50.0617, 42], [19.9354, 50.0546, 32], [19.9373, 50.0594, 45], [19.9384, 50.0560, 40]],
};
// In none of the sources, so placed by hand: the main tower of the High Castle in Malbork, about 66 m, and the
// spires of the cathedral in Opole, about 73 m (the survey ends at 62 m, where the towers do).
const EXTRA = {
  opole: [{ x: -157, z: -195, half: 3.3, bottom: 53, eaves: 56, top: 73 }, { x: -151, z: -180, half: 3.3, bottom: 53, eaves: 56, top: 73 }],
  malbork: [{ lon: 19.02815, lat: 54.03950, half: 5.2, bottom: 0, eaves: 58, top: 66 }],
};

const RADIUS = { opole: 1500, namyslow: 1300, krakow: 1500, kazimierz: 1500, malbork: 1300, gdansk: 1500 };

const numbers = (text) => text.trim().split(/\s+/).map(Number);

/** Rings of [x, y, z] in the local frame from one gml:Polygon. Some packages list points one by one, some in one string. */
function rings(polygon, frame) {
  return [...polygon.matchAll(/<gml:LinearRing\b[\s\S]*?<\/gml:LinearRing>/g)].map(([ring]) => {
    const v = [...ring.matchAll(/<gml:pos(?:List)?\b[^>]*>([^<]+)</g)].flatMap(([, text]) => numbers(text));
    const out = [];
    for (let i = 0; i + 5 < v.length; i += 3) { // the last point repeats the first
      const { lon, lat } = fromPl1992(v[i], v[i + 1]);
      const p = frame.toLocal(lon, lat);
      out.push([p.x, v[i + 2], p.z]);
    }
    return out;
  }).filter((ring) => ring.length >= 3);
}

function readBuilding(text, frame) {
  const surfaces = [];
  const kinds = [...text.matchAll(/<bldg:(Wall|Roof)Surface\b[\s\S]*?<\/bldg:\1Surface>/g)];
  if (kinds.length) {
    for (const [block, kind] of kinds) for (const [polygon] of block.matchAll(/<gml:Polygon\b[\s\S]*?<\/gml:Polygon>/g)) surfaces.push({ roof: kind === 'Roof', rings: rings(polygon, frame) });
    return { surfaces: surfaces.filter((s) => s.rings.length) };
  }
  // A block: the lowest level polygon is the outline, the highest gives the height.
  const flat = [...text.matchAll(/<gml:Polygon\b[\s\S]*?<\/gml:Polygon>/g)].map(([p]) => rings(p, frame)).filter((r) => r.length && r[0].every((p) => Math.abs(p[1] - r[0][0][1]) < 0.02));
  if (flat.length < 2) return null;
  flat.sort((a, b) => a[0][0][1] - b[0][0][1]);
  return { outline: flat[0], top: flat.at(-1)[0][0][1] };
}

/** Tall parts of buildings from OpenStreetMap: LOD1 blocks have no towers. */
async function towers({ lon, lat }, frame, radius) {
  const query = `[out:json][timeout:50];way["building:part"]["height"](around:${radius},${lat},${lon});out tags geom;`;
  const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'polska-z-lotu-ptaka build tool' }, body: `data=${encodeURIComponent(query)}` });
  if (!res.ok) throw new Error(`Overpass: ${res.status}`);
  return (await res.json()).elements.flatMap(({ tags, geometry }) => {
    const top = parseFloat(tags.height);
    if (!(top >= 28)) return [];
    const spire = /pyramidal|hipped|gabled|dome|onion|cone/.test(tags['roof:shape'] ?? '') ? parseFloat(tags['roof:height']) || 4 : 0;
    const ring = geometry.slice(0, -1).map((p) => { const q = frame.toLocal(p.lon, p.lat); return [q.x, q.z]; });
    return [{ tower: [ring], top, eaves: top - spire, bottom: parseFloat(tags.min_height) || 0 }];
  });
}

const [, , source, only] = process.argv;
const list = [];
await fs.mkdir(new URL('../public/budynki/', import.meta.url), { recursive: true });
for (const [id, radius] of Object.entries(RADIUS)) {
  const place = PLACES.find((p) => p.id === id);
  const frame = new Frame(place.lon, place.lat);
  const brick = (BRICK[id] ?? []).map(([lon, lat, r]) => { const p = frame.toLocal(lon, lat); return [Math.round(p.x), Math.round(p.z), r]; });
  list.push({ id, lon: place.lon, lat: place.lat, radius, brick });
  if (only && only !== id) continue;
  const folder = path.join(source, id);
  const files = (await fs.readdir(folder, { recursive: true })).filter((f) => f.endsWith('.gml'));
  const buildings = [];
  for (const file of files) {
    const handle = await fs.open(path.join(folder, file));
    const head = (await handle.read(Buffer.alloc(8192), 0, 8192, 0)).buffer.toString();
    await handle.close();
    // Most files say which area they cover, so the ones far away need not be read.
    const [low, high] = [/lowerCorner>([^<]+)/, /upperCorner>([^<]+)/].map((r) => { const m = r.exec(head); if (!m) return null; const v = numbers(m[1]); const g = fromPl1992(v[0], v[1]); return frame.toLocal(g.lon, g.lat); });
    if (low && high && (low.x > radius || high.x < -radius || high.z > radius || low.z < -radius)) continue;
    const text = await fs.readFile(path.join(folder, file), 'utf8');
    for (const [block] of text.matchAll(/<bldg:Building\b[\s\S]*?<\/bldg:Building>/g)) {
      const b = readBuilding(block, frame);
      const first = b && (b.outline?.[0][0] ?? b.surfaces[0]?.rings[0][0]);
      if (first && Math.hypot(first[0], first[2]) < radius) buildings.push(b);
    }
  }
  const blocks = buildings.some((b) => b.outline);
  if (blocks) buildings.push(...await towers(place, frame, radius));
  for (const e of EXTRA[id] ?? []) {
    const { x, z } = e.lon ? frame.toLocal(e.lon, e.lat) : e;
    buildings.push({ ...e, tower: [[[x - e.half, z - e.half], [x + e.half, z - e.half], [x + e.half, z + e.half], [x - e.half, z + e.half]]] });
  }
  const packed = packCity(buildings);
  await fs.writeFile(new URL(`../public/budynki/${id}.bin`, import.meta.url), packed);
  console.log(id, files.length, 'files,', buildings.length, 'buildings,', Math.round(packed.byteLength / 1024), 'KB');
}
await fs.writeFile(new URL('../src/data/cities.json', import.meta.url), `${JSON.stringify(list, null, 1)}\n`);
