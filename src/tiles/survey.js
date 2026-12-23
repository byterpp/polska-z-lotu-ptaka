// Measured buildings of the whole country, a few bytes each: where, how high, what roof, and towers.
// Outlines come from the map; these numbers say what stands on them. Made by narzedzia/wysokosci.js.
//
// One file covers a map tile of zoom 11 and is packed with gzip. Inside: the number of records (uint32),
// then column after column: x and y (uint16, share of the tile), height of the eaves above the ground
// (uint16, dm), rise of the roof (uint8, 0.2 m), kind (uint8), half length and half width (uint8, 0.25 m),
// direction of the long side (uint8, half a turn = 256).

export const SURVEY_ZOOM = 11;
export const KIND = { block: 0, flat: 1, gable: 2, gableAcross: 3, hip: 4, mixed: 5, tower: 6 };

export function packSurvey(records) {
  const n = records.length;
  const out = new Uint8Array(4 + n * 11);
  const view = new DataView(out.buffer);
  view.setUint32(0, n, true);
  const clamp = (v, most) => Math.min(most, Math.max(0, Math.round(v)));
  records.forEach((r, i) => {
    view.setUint16(4 + i * 2, clamp(r.x * 65536, 65535), true);
    view.setUint16(4 + n * 2 + i * 2, clamp(r.y * 65536, 65535), true);
    view.setUint16(4 + n * 4 + i * 2, clamp(r.height * 10, 65535), true);
    [r.rise * 5, r.kind, r.half[0] * 4, r.half[1] * 4, ((((r.turn / Math.PI) % 1) + 1) % 1) * 256 % 256].forEach((v, k) => { out[4 + n * (6 + k) + i] = clamp(v, 255); });
  });
  return out;
}

export function unpackSurvey(buffer) {
  const view = new DataView(buffer);
  const n = view.getUint32(0, true);
  const b = new Uint8Array(buffer);
  return Array.from({ length: n }, (_, i) => ({
    x: view.getUint16(4 + i * 2, true) / 65536,
    y: view.getUint16(4 + n * 2 + i * 2, true) / 65536,
    height: view.getUint16(4 + n * 4 + i * 2, true) / 10,
    rise: b[4 + n * 6 + i] / 5,
    kind: b[4 + n * 7 + i],
    half: [b[4 + n * 8 + i] / 4, b[4 + n * 9 + i] / 4],
    turn: (b[4 + n * 10 + i] / 256) * Math.PI,
  }));
}
