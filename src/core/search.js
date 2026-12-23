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
