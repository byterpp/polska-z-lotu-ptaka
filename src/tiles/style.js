// What the walls look like. Nobody has photographed every facade in the country, so a building gets the walls
// typical for its kind: judged by its shape, height and towers, with the colour from the map if someone noted it.

/** Kinds of walls; the shader draws windows and materials by these numbers. ROOF marks roofs. */
export const STYLE = { house: 0, brick: 1, panel: 2, tenement: 3, hall: 4, church: 5 };
export const ROOF = 9;

const PALETTE = {
  house: [[236, 226, 204], [240, 236, 226], [226, 206, 170], [214, 196, 176], [232, 216, 186], [222, 222, 214], [206, 178, 142], [196, 122, 92]],
  panel: [[226, 224, 216], [234, 226, 204], [216, 220, 220], [230, 212, 184], [220, 226, 212], [236, 220, 206]],
  tenement: [[222, 196, 146], [208, 178, 140], [226, 210, 178], [198, 160, 122], [214, 202, 186], [186, 146, 118], [206, 190, 158], [216, 168, 128]],
  hall: [[196, 202, 206], [176, 188, 198], [206, 204, 196], [150, 170, 190], [188, 192, 186]],
  church: [[232, 222, 200], [224, 208, 176], [214, 204, 190]],
  brick: [[158, 84, 62], [146, 76, 58], [168, 96, 72]],
};

/**
 * `half`: half sides of the building, longer first, metres. `pitched`: does it have a sloped roof.
 * `tower`: does something tall stand on it. `color`: from the map, if known.
 */
export function chooseStyle({ height, area, half, pitched, tower = false, brick = false, color = null, seed }) {
  let kind;
  const red = color && color[0] > color[1] * 1.5 && color[0] > color[2] * 1.5;
  if (red && height >= 14 && pitched && area > 250) brick = true; // a Gothic church, whatever the map calls it
  if (tower && area < 5000 && height > 5) kind = brick || seed < 0.4 ? 'brick' : 'church';
  else if (brick) kind = 'brick';
  else if (height >= 24 || (height >= 12.5 && !pitched && half[0] > half[1] * 1.7)) kind = 'panel';
  else if (area > 700 && height < 13 && !pitched) kind = 'hall';
  else if (height >= 8.5 && area > 90) kind = pitched || area > 250 ? 'tenement' : 'panel';
  else if (area > 1400) kind = 'hall';
  else kind = 'house';
  const list = PALETTE[kind];
  return { style: STYLE[kind], color: (kind === 'brick' && red ? null : color) ?? list[Math.floor(((seed * 7919) % 1) * list.length)] };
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
