// Builds src/data/gazetteer.json, the list of places for the search box, from GeoNames (CC BY 4.0).
//
//   node narzedzia/miejsca.js path/to/PL.txt      (from https://download.geonames.org/export/dump/PL.zip)
import fs from 'node:fs/promises';

const REGIONS = {
  72: 'dolnośląskie', 73: 'kujawsko-pomorskie', 74: 'łódzkie', 75: 'lubelskie', 76: 'lubuskie', 77: 'małopolskie', 78: 'mazowieckie', 79: 'opolskie',
  80: 'podkarpackie', 81: 'podlaskie', 82: 'pomorskie', 83: 'śląskie', 84: 'świętokrzyskie', 85: 'warmińsko-mazurskie', 86: 'wielkopolskie', 87: 'zachodniopomorskie',
};
const FIX = { Warsaw: 'Warszawa' };
const KINDS = { MT: 'szczyt', PK: 'szczyt', HLL: 'szczyt', PASS: 'przełęcz', LK: 'jezioro', RSV: 'jezioro', CSTL: 'zamek', FLLS: 'wodospad', ISL: 'wyspa', LTHSE: 'latarnia' };

const rows = (await fs.readFile(process.argv[2], 'utf8')).split('\n').filter(Boolean).map((line) => line.split('\t'));
const out = [];
const seen = new Set();
for (const r of rows) {
  const [name, lat, lon, cls, code, admin, population, dem] = [(FIX[r[1]] ?? r[1]).replace(/\s+/g, ' '), Number(r[4]), Number(r[5]), r[6], r[7], r[10], Number(r[14]), Number(r[16])];
  let kind = KINDS[code];
  let weight;
  if (cls === 'P' && !['PPLX', 'PPLQ', 'PPLH'].includes(code) && population >= 1500) {
    kind = 'miejscowość';
    weight = Math.min(99, Math.round(Math.log10(population) * 16));
  } else if (kind === 'szczyt') weight = Math.min(80, Math.round(dem / 32));
  else if (kind) weight = 25;
  else continue;
  // GeoNames sometimes lists one thing twice.
  const key = `${name}|${kind}|${lat.toFixed(1)}|${lon.toFixed(1)}`;
  if (seen.has(key) || !REGIONS[admin]) continue;
  seen.add(key);
  out.push([name, REGIONS[admin], kind, Number(lon.toFixed(4)), Number(lat.toFixed(4)), weight]);
}
out.sort((a, b) => b[5] - a[5] || a[0].localeCompare(b[0], 'pl'));
const file = new URL('../src/data/gazetteer.json', import.meta.url);
await fs.writeFile(file, `[\n${out.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
console.log(out.length, 'places,', (await fs.stat(file)).size, 'bytes');
