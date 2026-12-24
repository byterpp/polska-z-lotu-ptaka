// What the walls and roofs look like. Nobody has photographed every facade in the country, so a building gets the
// walls typical for its kind: judged by its shape, height and towers, with the colour from the map if someone noted it.

/** Kinds of walls; the shader draws windows and materials by these numbers. ROOF marks roofs. */
export const STYLE = { house: 0, brick: 1, panel: 2, tenement: 3, hall: 4, church: 5, public: 6, office: 7 };
export const ROOF = 9;
/** What a sloped roof is covered with; the mesh stores ROOF + 10 * material. */
export const COVER = { clay: 0, metal: 1, dark: 2 };

// Plaster in Polish towns: greys, creams and dull ochres, a few years after the last painting.
const PALETTE = {
  house: [[206, 200, 186], [214, 210, 202], [196, 184, 162], [184, 174, 158], [200, 188, 164], [190, 190, 184], [176, 160, 138], [168, 118, 98]],
  panel: [[190, 188, 182], [198, 192, 178], [180, 184, 184], [194, 182, 164], [184, 188, 178], [200, 190, 180]],
  tenement: [[182, 168, 142], [166, 152, 130], [190, 180, 160], [158, 142, 122], [172, 168, 160], [148, 140, 130], [178, 164, 138], [170, 148, 132], [150, 150, 146], [162, 164, 150]],
  hall: [[176, 180, 182], [160, 168, 174], [184, 182, 176], [146, 156, 166], [168, 170, 166]],
  church: [[204, 196, 180], [196, 184, 162], [186, 178, 166]],
  public: [[186, 178, 160], [172, 166, 154], [194, 182, 156], [164, 156, 144], [180, 166, 148]],
  office: [[150, 154, 156], [170, 168, 162], [128, 132, 136], [184, 180, 172]],
  brick: [[128, 90, 76], [118, 82, 70], [136, 100, 84]],
};

/** A wall is never as loud as the colour somebody picked for it in the map: dust, shade and years take their share. */
function weathered(c) {
  const top = Math.max(...c);
  const keep = Math.min(1, (0.16 * top) / (top - Math.min(...c) || 1));
  const gray = (c[0] + c[1] + c[2]) / 3;
  return c.map((v) => Math.round((gray + (v - gray) * keep) * (top > 190 ? 190 / top : 1)));
}

/**
 * `half`: half sides of the building, longer first, metres. `pitched`: does it have a sloped roof.
 * `tower`: does something tall stand on it. `color`: from the map, if known. `around`: random number shared by the
 * whole neighbourhood, because a church is often drawn as several buildings, and all must be of one stuff.
 */
export function chooseStyle({ height, area, half, pitched, tower = false, brick = false, color = null, seed, around = seed }) {
  let kind;
  const red = color && color[0] > color[1] * 1.5 && color[0] > color[2] * 1.5;
  if (red && height >= 14 && pitched && area > 250) brick = true; // a Gothic church, whatever the map calls it
  if (tower && area < 5000 && height > 5) kind = brick || height >= 22 || around < 0.6 ? 'brick' : 'church'; // the tallest old churches are mostly Gothic
  else if (brick) kind = 'brick';
  else if (pitched && height >= 11 && ((area > 1100 && half[1] > 9) || height >= 22)) kind = 'public'; // theatres, schools, courts
  else if (!pitched && height >= 10 && half[1] > 10.5 && area > 500) kind = 'office'; // too deep for flats
  else if (height >= 24 || (height >= 12.5 && !pitched && half[0] > half[1] * 1.7)) kind = 'panel';
  else if (area > 700 && height < 13 && !pitched) kind = 'hall';
  else if (height >= 8.5 && area > 90) kind = pitched || area > 250 ? 'tenement' : 'panel';
  else if (area > 1400) kind = 'hall';
  else kind = 'house';
  const list = PALETTE[kind];
  return { style: STYLE[kind], color: kind !== 'brick' && color ? weathered(color) : list[Math.floor(((seed * 7919) % 1) * list.length)] };
}

/**
 * Colour and cover of a roof from a few samples of the aerial photo. Samples in shade and the brightest ones are
 * left out, and what remains is pulled towards real materials: a crown or a street next to the roof leaks into it.
 */
export function roofLook(samples, seed = 0.5) {
  const light = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  const sorted = [...samples].sort((a, b) => light(a) - light(b));
  const from = Math.floor(sorted.length * 0.4);
  const some = sorted.slice(from, Math.max(from + 1, Math.ceil(sorted.length * 0.85)));
  const mean = [0, 1, 2].map((q) => some.reduce((s, c) => s + c[q], 0) / some.length);
  const l = Math.max(1, light(mean));
  const clay = mean[0] > mean[2] * 1.2 && mean[0] > mean[1] * 1.08;
  const level = Math.min(clay ? 108 : 146, Math.max(clay ? 72 : 58, l));
  const typical = clay ? (seed < 0.55 ? [1.27, 0.92, 0.79] : seed < 0.85 ? [1.2, 0.94, 0.85] : [1.33, 0.9, 0.73]) : [1, 1, 1];
  const color = mean.map((v, q) => Math.round(level * ((v / l) * 0.4 + typical[q] * 0.6)));
  return { color, cover: clay ? COVER.clay : l > 105 || seed < 0.35 ? COVER.metal : COVER.dark };
}

const NAMES = { white: [240, 240, 236], beige: [226, 212, 182], yellow: [230, 200, 120], brown: [140, 100, 72], red: [166, 70, 56], gray: [168, 168, 166], grey: [168, 168, 166], green: [150, 176, 140], orange: [220, 150, 96], pink: [226, 176, 166], blue: [140, 166, 196], firebrick: [158, 78, 58], black: [60, 60, 62], cream: [238, 226, 196] };

/** Colour written in the map ("#d9c7a0" or a name) as three bytes, or null. */
export function readColor(text) {
  const c = parse(text);
  if (!c) return null;
  // People write "red" for brick and "yellow" for cream; no wall is as loud as a pure colour on a screen.
  const top = Math.max(...c);
  const spread = top - Math.min(...c);
  const keep = Math.min(1, (0.5 * top) / (spread || 1));
  const gray = (c[0] + c[1] + c[2]) / 3;
  return c.map((v) => Math.round((gray + (v - gray) * keep) * (keep < 1 ? 0.92 : 1)));
}

function parse(text) {
  if (!text) return null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)?.[1];
  if (!hex) return NAMES[text.toLowerCase()] ?? null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
