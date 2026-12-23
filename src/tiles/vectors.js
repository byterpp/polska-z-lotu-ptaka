// OpenStreetMap vector tiles (OpenMapTiles schema): water and forest masks, names, building footprints.
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

export const VECTOR_ZOOM = 14;
export const readVectorTile = (buffer) => new VectorTile(new PbfReader(buffer));

const FOREST = new Set(['wood', 'forest']);

/** Colour of a feature in the mask (red water, green forest), with a width in metres for lines, or null. */
export function classify(layer, props) {
  if (props.brunnel === 'tunnel') return null;
  if (layer === 'water') return props.intermittent ? null : { color: '#f00' };
  if (layer === 'waterway') return props.class === 'river' ? { color: '#f00', width: 6 } : null;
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
  for (const name of ['landcover', 'water', 'waterway']) {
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

const WATER_NAMES = new Set(['lake', 'reservoir', 'sea', 'bay']);
const PLACE_RANK = { city: 100, town: 80, village: 45, hamlet: 15, suburb: 30 };

/** Name of a feature in Polish if there is one. */
const nameOf = (props) => props['name:pl'] || props['name:latin'] || props.name;

/** Names worth showing in the air, with an importance used when labels collide. */
export function readLabels(tile) {
  const out = [];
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
  return out;
}
