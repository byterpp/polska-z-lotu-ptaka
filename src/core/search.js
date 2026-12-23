// Search in the built-in list of places: no server, no waiting, works with or without Polish letters.

const PLAIN = { ł: 'l', Ł: 'l' };
export const plain = (text) => text.replace(/[łŁ]/g, (c) => PLAIN[c]).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Rows of the data file ([name, region, kind, lon, lat, weight]) as objects ready to search. */
export const readGazetteer = (rows) => rows.map(([name, region, kind, lon, lat, weight]) => ({ name, region, kind, lon, lat, weight, key: plain(name) }));

/** Best matches: whole names first, then beginnings, then beginnings of later words; bigger places win ties. */
export function search(places, query, limit = 7) {
  const q = plain(query);
  if (!q) return [];
  const found = [];
  for (const p of places) {
    let score;
    if (p.key === q) score = 300;
    else if (p.key.startsWith(q)) score = 200;
    else if (` ${p.key}`.includes(` ${q}`)) score = 100;
    else continue;
    found.push({ p, score: score + p.weight });
  }
  return found.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name, 'pl')).slice(0, limit).map((f) => f.p);
}

/** Nearest town or peak to a point: [name, distance in km]. */
export function nearest(places, lon, lat) {
  let best = [null, Infinity];
  for (const p of places) {
    const d = Math.hypot((p.lon - lon) * Math.cos((lat * Math.PI) / 180), p.lat - lat) * 111.2;
    if (d < best[1]) best = [p, d];
  }
  return best;
}

/** Reads the answer of the state address service (GUGiK UUG); it gives degrees when asked for EPSG:4326. */
export function readAddresses(answer) {
  return Object.values(answer?.results ?? {}).slice(0, 5).flatMap((r) => {
    const [lon, lat] = [Number(r.x), Number(r.y)];
    if (!(lon > 14 && lon < 24.3 && lat > 48.9 && lat < 55)) return [];
    const street = [r.street, r.number].filter(Boolean).join(' ');
    return [{ name: street ? `${street}, ${r.city}` : r.city, region: (r.jednostka ?? '').replace(/[{}]/g, '').split(',')[1] ?? '', kind: 'adres', lon, lat, weight: 50 }];
  });
}

export async function findAddresses(query) {
  const res = await fetch(`https://services.gugik.gov.pl/uug/?request=GetAddress&srid=4326&address=${encodeURIComponent(query.trim())}`, { signal: AbortSignal.timeout(6000) });
  return readAddresses(await res.json());
}
