// OpenStreetMap vector tiles (OpenMapTiles schema): water and forest masks, names, building footprints.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

export const VECTOR_ZOOM = 14;
export const readVectorTile = (buffer) => new VectorTile(new PbfReader(buffer));

const FOREST = new Set(['wood', 'forest']);

/** Widths in metres and looks of roads. `mark`: a dashed line in the middle. */
const ROADS = {
  motorway: { width: 11, color: '#6b6c6e', mark: true }, trunk: { width: 10, color: '#6b6c6e', mark: true }, primary: { width: 8.5, color: '#717274', mark: true },
  secondary: { width: 7.5, color: '#747577', mark: true }, tertiary: { width: 6.5, color: '#77787a', mark: true }, minor: { width: 5.2, color: '#7d7d7d' },
  service: { width: 3.4, color: '#878583' }, track: { width: 2.4, color: '#9a8a70' }, path: { width: 1.8, color: '#a39c90' }, rail: { width: 3.2, color: '#75695f' },
};

/** Colour of a feature in the mask (red water, green forest, blue houses and roads, where no tree may stand), with a width in metres for lines, or null. */
export function classify(layer, props) {
  if (props.brunnel === 'tunnel') return null;
  if (layer === 'water') return props.intermittent ? null : { color: '#f00' };
  if (layer === 'waterway') return props.class === 'river' ? { color: '#f00', width: 6 } : null;
  if (layer === 'building') return { color: '#00f' };
  if (layer === 'transportation') { const w = ROADS[props.class]?.width; return w && props.class !== 'path' ? { color: '#00f', width: w } : null; }
  if (layer === 'landcover') return FOREST.has(props.class) ? { color: '#0f0' } : null;
  return null;
}

/** Draws the mask of a region of a vector tile. `region` is in shares of the whole tile, `metres` its side. */
export function paintMask(ctx, tile, region, metres) {
  const side = ctx.canvas.width;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, side, side);
  if (!tile) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const name of ['landcover', 'water', 'waterway', 'transportation', 'building']) {
    const layer = tile.layers[name];
    if (!layer) continue;
    const scale = side / region.side / layer.extent;
    const ox = (region.px / region.side) * side;
    const oy = (region.py / region.side) * side;
    for (let f = 0; f < layer.length; f++) {
      const feature = layer.feature(f);
      const style = classify(name, feature.properties);
      if (!style || feature.type !== (style.width ? 2 : 3)) continue;
      ctx.beginPath();
      for (const ring of feature.loadGeometry()) ring.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x * scale - ox, p.y * scale - oy));
      if (style.width) {
        ctx.strokeStyle = style.color;
        ctx.lineWidth = Math.max(0.7, (style.width / metres) * side);
        ctx.stroke();
      } else {
        ctx.fillStyle = style.color;
        ctx.fill();
      }
    }
  }
}

/**
 * Draws roads over the aerial photo: sharp edges and lines instead of a blur with parked cars. The photo shows
 * through a little, so the colour still belongs to the place. `pixels` is the size of the picture.
 */
export function paintRoads(ctx, tile, region, metres) {
  const layer = tile?.layers.transportation;
  if (!layer) return;
  const side = ctx.canvas.width;
  const scale = side / region.side / layer.extent;
  const [ox, oy] = [(region.px / region.side) * side, (region.py / region.side) * side];
  const px = side / metres;
  const roads = [];
  for (let f = 0; f < layer.length; f++) {
    const feature = layer.feature(f);
    const { class: kind, brunnel, ramp } = feature.properties;
    const road = ROADS[kind];
    if (!road || feature.type !== 2 || brunnel === 'tunnel') continue;
    roads.push({ road, width: road.width * (ramp ? 0.7 : 1), lines: feature.loadGeometry() });
  }
  roads.sort((a, b) => a.width - b.width);
  const stroke = (lines) => { ctx.beginPath(); for (const line of lines) line.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x * scale - ox, p.y * scale - oy)); ctx.stroke(); };
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Kerbs and pavements first, then all asphalt, so that crossings are open.
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = '#a9a59d';
  for (const { road, width, lines } of roads) if (width > 4.5 && road !== ROADS.motorway) { ctx.lineWidth = (width + 2.6) * px; stroke(lines); }
  ctx.globalAlpha = 0.72;
  for (const { road, width, lines } of roads) { ctx.strokeStyle = road.color; ctx.lineWidth = width * px; if (ctx.lineWidth > 0.9) stroke(lines); }
  if (px > 2) {
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = '#e8e6df';
    ctx.lineCap = 'butt';
    ctx.lineWidth = Math.max(0.8, 0.16 * px);
    ctx.setLineDash([3 * px, 4 * px]);
    for (const { road, lines } of roads) if (road.mark) stroke(lines);
  }
  ctx.restore();
}

const LANDMARKS = { town_hall: 34, railway: 30, castle: 40, place_of_worship: 22, stadium: 26, museum: 16, hospital: 20, college: 16, school: 12, theatre: 18, monument: 14 };

const WATER_NAMES = new Set(['lake', 'reservoir', 'sea', 'bay']);
const PLACE_RANK = { city: 100, town: 80, village: 45, hamlet: 15, suburb: 30 };

/** Name of a feature in Polish if there is one. */
const nameOf = (props) => props['name:pl'] || props['name:latin'] || props.name;

/** Streets of a tile, each named once, in the middle of its longest piece. */
function readStreets(tile) {
  const layer = tile.layers.transportation_name;
  const best = new Map();
  for (let f = 0; layer && f < layer.length; f++) {
    const feature = layer.feature(f);
    const name = nameOf(feature.properties);
    if (feature.type !== 2 || !name) continue;
    for (const line of feature.loadGeometry()) {
      let length = 0;
      for (let i = 1; i < line.length; i++) length += Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
      if (length <= (best.get(name)?.length ?? 0)) continue;
      const middle = line[Math.floor(line.length / 2)];
      best.set(name, { length, u: middle.x / layer.extent, v: middle.y / layer.extent });
    }
  }
  return [...best].filter(([, s]) => s.u >= 0 && s.v >= 0 && s.u < 1 && s.v < 1).map(([name, s]) => ({ kind: 'street', name, u: s.u, v: s.v, weight: Math.min(24, 5 + s.length / 45) }));
}

const STOPS = new Set(['bus', 'railway_halt', 'tram_stop', 'bus_stop']);

/** Names worth showing in the air, with an importance used when labels collide. `close` adds streets and landmarks. */
export function readLabels(tile, close = false) {
  const out = close ? readStreets(tile) : [];
  const each = (name, use) => {
    const layer = tile.layers[name];
    for (let f = 0; layer && f < layer.length; f++) {
      const feature = layer.feature(f);
      if (feature.type !== 1 || !nameOf(feature.properties)) continue;
      const p = feature.loadGeometry()[0][0];
      const found = use(feature.properties);
      if (found && p.x >= 0 && p.y >= 0 && p.x < layer.extent && p.y < layer.extent) out.push({ u: p.x / layer.extent, v: p.y / layer.extent, name: nameOf(feature.properties), ...found });
    }
  };
  each('mountain_peak', (p) => ({ kind: 'peak', ele: Number(p.ele) || null, weight: 30 + (Number(p.ele) || 0) / 25 - (p.rank || 9) * 2 }));
  each('water_name', (p) => (WATER_NAMES.has(p.class) ? { kind: 'water', weight: p.class === 'lake' ? 42 : 60 } : null));
  each('place', (p) => (PLACE_RANK[p.class] ? { kind: 'place', weight: PLACE_RANK[p.class] - (p.rank || 0) } : null));
  // A stop called after the theatre next to it ("Teatr Bagatela 02") is not the theatre.
  if (close) each('poi', (p) => (!/ \d\d$/.test(nameOf(p)) && !STOPS.has(p.class) && (LANDMARKS[p.class] || LANDMARKS[p.subclass]) ? { kind: 'landmark', weight: (LANDMARKS[p.subclass] ?? LANDMARKS[p.class]) + 6 } : null));
  return out;
}
