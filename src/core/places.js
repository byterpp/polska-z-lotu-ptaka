import FACADES from '../data/facades.json' with { type: 'json' };

// Ready flights. `radius` is the size of the loop, `clearance` the height above the highest ground nearby,
// `after` (minutes from sunrise) replaces the time of the mode where low light would hide the town,
// `side` turns the first view away from the sun (degrees), so that the light comes from the side.
export const PLACES = [
  { id: 'tatry', name: 'Giewont', region: 'Tatry', lon: 19.934, lat: 49.251, radius: 3000, clearance: 230, side: 40 },
  { id: 'morskie-oko', name: 'Morskie Oko', region: 'Tatry', lon: 20.0745, lat: 49.196, radius: 1900, clearance: 220, side: 55 },
  { id: 'pieniny', name: 'Trzy Korony', region: 'Pieniny', lon: 20.414, lat: 49.414, radius: 2100, clearance: 190, side: -35 },
  { id: 'sniezka', name: 'Śnieżka', region: 'Karkonosze', lon: 15.74, lat: 50.736, radius: 2500, clearance: 210, side: 35 },
  { id: 'bieszczady', name: 'Połonina Caryńska', region: 'Bieszczady', lon: 22.605, lat: 49.134, radius: 2700, clearance: 230, side: 30 },
  { id: 'ojcow', name: 'Ojców', region: 'Jura Krakowsko-Częstochowska', lon: 19.829, lat: 50.211, radius: 1300, clearance: 150, side: 30 },
  { id: 'krakow', name: 'Wawel', region: 'Kraków', lon: 19.9355, lat: 50.0545, radius: 1000, clearance: 170, side: 40 },
  { id: 'kazimierz', name: 'Kazimierz Dolny', region: 'Lubelskie', lon: 21.947, lat: 51.323, radius: 1500, clearance: 150, side: -40 },
  { id: 'malbork', name: 'Zamek w Malborku', region: 'Żuławy', lon: 19.0275, lat: 54.0398, radius: 750, clearance: 120, side: 45 },
  { id: 'opole', name: 'Opole', region: 'Opolskie', lon: 17.9222, lat: 50.6685, radius: 900, clearance: 130, side: 125, after: 135 },
  { id: 'namyslow', name: 'Namysłów', region: 'Opolskie', lon: 17.7166, lat: 51.0757, radius: 700, clearance: 110, side: 125, after: 135 },
  { id: 'boguszow', name: 'Boguszów-Gorce', region: 'Sudety Wałbrzyskie', lon: 16.2049, lat: 50.7553, radius: 800, clearance: 120, side: 125, after: 135 },
  { id: 'gdansk', name: 'Gdańsk', region: 'Pomorze', lon: 18.6535, lat: 54.3495, radius: 1100, clearance: 170, side: 40 },
];

/** Centres with photographed walls, shown from close by. The list is made by narzedzia/sciany.js. */
export const CENTRES = FACADES.map(({ id, name, lon, lat, radius }) => ({ id: `centrum-${id}`, name, region: 'ściany ze zdjęć', lon, lat, radius, clearance: radius < 250 ? 60 : 75, side: 125, after: 135 }));

// Each mode has its own day of the year: the sun really stood there. `after` is minutes from sunrise,
// `turn` moves the first view further from the sun, so that snow slopes are lit and not in shade.
export const MODES = [
  { id: 'wschod', name: 'Wschód słońca', date: '2026-06-24', after: 24 },
  { id: 'mgla', name: 'Mgła', date: '2026-10-10', after: 50 },
  { id: 'snieg', name: 'Śnieg', date: '2026-01-18', after: 70, turn: 75 },
];

export function customPlace(lon, lat, name, region) {
  const id = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  return { id, name: name || `${lat.toFixed(3)}° N, ${lon.toFixed(3)}° E`, region: region || '', lon, lat, radius: 1100, clearance: 130, side: 125, after: 135, custom: true };
}

/** `#tatry/mgla` or `#49.2510,19.9340/snieg`. Unknown parts fall back to the first place and mode. */
export function parseHash(hash) {
  let text = hash.replace(/^#/, '');
  try { text = decodeURIComponent(text); } catch { /* a broken link opens the default flight */ }
  const [where = '', how = ''] = text.split('/');
  const mode = MODES.find((m) => m.id === how) ?? MODES[0];
  const known = [...PLACES, ...CENTRES].find((p) => p.id === where);
  if (known) return { place: known, mode };
  const match = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(where);
  if (match) {
    const lat = Number(match[1]);
    const lon = Number(match[2]);
    if (Math.abs(lat) <= 80 && Math.abs(lon) <= 180) return { place: customPlace(lon, lat), mode };
  }
  return { place: PLACES[0], mode };
}

export const hashOf = (place, mode) => `#${place.id}/${mode.id}`;
