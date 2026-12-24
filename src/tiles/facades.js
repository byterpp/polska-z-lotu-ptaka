// Light models of city centres with photographed walls: packing and unpacking of their geometry.
// Made by narzedzia/sciany.js, drawn by render/facades.js.
//
// File: number of parts (uint32), box of the whole (6 float32: least x, y, z, then size), and for each part the
// numbers of vertices and indices and the lengths of both blocks (uint32 each). Then the blocks, compressed with
// the codecs of meshoptimizer: vertices of 12 bytes (x, y, z as shares of the box, zero, u, v; uint16 each) and
// triangles. The whole is packed with gzip on top.
import { MeshoptDecoder } from 'meshoptimizer/decoder';

const STRIDE = 12;
// Steps of 1.2 cm over 200 m and an eighth of a pixel in a picture of 2048: finer ones only cost bytes.
const FINE = 4;

/** `encoder` is MeshoptEncoder, ready to use; it is passed in, because the page never needs it. */
export function packMesh(parts, encoder) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  const tidy = parts.map(({ position, uv, index }) => {
    // Only the vertices that are still in use, in an order that compresses well.
    const next = Uint32Array.from(index);
    const [remap, count] = encoder.reorderMesh(next, true, true);
    const order = new Uint32Array(count);
    remap.forEach((to, from) => { if (to !== 0xffffffff) order[to] = from; });
    for (const i of order) for (let k = 0; k < 3; k++) { const v = position[i * 3 + k]; if (v < low[k]) low[k] = v; if (v > high[k]) high[k] = v; }
    return { position, uv, order, index: next };
  });
  const size = high.map((v, k) => Math.max(1e-3, v - low[k]));
  const share = (v) => { const s = Math.min(1, Math.max(0, v)) * 65535; return Math.min(65535, Math.round(s / FINE) * FINE); };
  const blocks = tidy.map((p) => {
    const vertices = new Uint16Array(p.order.length * 6);
    p.order.forEach((i, n) => {
      for (let k = 0; k < 3; k++) vertices[n * 6 + k] = share((p.position[i * 3 + k] - low[k]) / size[k]);
      for (let k = 0; k < 2; k++) vertices[n * 6 + 4 + k] = share(p.uv[i * 2 + k]);
    });
    return [
      encoder.encodeVertexBuffer(new Uint8Array(vertices.buffer), p.order.length, STRIDE),
      encoder.encodeIndexBuffer(new Uint8Array(p.index.buffer), p.index.length, 4),
    ];
  });
  const head = 28 + tidy.length * 16;
  const buffer = new Uint8Array(blocks.reduce((s, [v, i]) => s + v.length + i.length, head));
  const view = new DataView(buffer.buffer);
  view.setUint32(0, tidy.length, true);
  [...low, ...size].forEach((v, k) => view.setFloat32(4 + k * 4, v, true));
  let at = head;
  tidy.forEach((p, n) => {
    [p.order.length, p.index.length, blocks[n][0].length, blocks[n][1].length].forEach((v, k) => view.setUint32(28 + n * 16 + k * 4, v, true));
    for (const block of blocks[n]) { buffer.set(block, at); at += block.length; }
  });
  return { buffer, box: [...low, ...size] };
}

export async function unpackMesh(data) {
  await MeshoptDecoder.ready;
  const view = new DataView(data);
  const count = view.getUint32(0, true);
  const box = Array.from({ length: 6 }, (_, k) => view.getFloat32(4 + k * 4, true));
  let at = 28 + count * 16;
  const parts = Array.from({ length: count }, (_, n) => {
    const [vertices, indices, first, second] = [0, 4, 8, 12].map((k) => view.getUint32(28 + n * 16 + k, true));
    const raw = new Uint8Array(vertices * STRIDE);
    MeshoptDecoder.decodeVertexBuffer(raw, vertices, STRIDE, new Uint8Array(data, at, first));
    const index = new Uint32Array(indices);
    MeshoptDecoder.decodeIndexBuffer(new Uint8Array(index.buffer), indices, 4, new Uint8Array(data, at + first, second));
    at += first + second;
    const all = new Uint16Array(raw.buffer);
    const [position, uv] = [new Uint16Array(vertices * 3), new Uint16Array(vertices * 2)];
    for (let i = 0; i < vertices; i++) {
      position.set(all.subarray(i * 6, i * 6 + 3), i * 3);
      uv.set(all.subarray(i * 6 + 4, i * 6 + 6), i * 2);
    }
    return { position, uv, index };
  });
  return { box, parts };
}

/**
 * Level of each sheet: the nearest `sharp` within 450 m are fine, those in view first, and the nearest one or two of
 * these get the sharpest pictures where a city has them. `sharp` tells the class of the device.
 */
export function chooseLevels(sheets, sharp, detail) {
  const rank = (s) => s.distance + (s.visible ? 0 : 250);
  const near = sheets.filter((s) => s.distance < 450).sort((a, b) => rank(a) - rank(b)).slice(0, sharp);
  const best = detail ? (sharp >= 12 ? 2 : sharp >= 5 ? 1 : 0) : 0;
  const levels = new Map(sheets.map((s) => [s, 'b']));
  near.forEach((s, k) => levels.set(s, k < best && s.visible && s.distance < 120 ? 'c' : 'a'));
  return levels;
}

/** Pixels of the map covered by a sheet: whole ones outwards, so that no strip stays free between neighbours. */
export function covered(low, size, { x0, z0, side }, pixels) {
  const px = (v, o) => ((v - o) / side) * pixels;
  const fit = (v) => Math.min(pixels, Math.max(0, v));
  return [fit(Math.floor(px(low[0], x0))), fit(Math.ceil(px(low[0] + size[0], x0))), fit(Math.floor(px(low[2], z0))), fit(Math.ceil(px(low[2] + size[2], z0)))];
}
