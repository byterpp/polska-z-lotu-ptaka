// Where the data comes from. All of it is open and served with CORS, so the page needs no server of its own.

const PHOTO = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMTS/StandardResolution?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0'
  + '&LAYER=ORTOFOTOMAPA&STYLE=default&FORMAT=image/jpeg&TILEMATRIXSET=EPSG:3857';

let vectorTemplate = null;

export const SOURCES = {
  heights: (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`,
  satellite: (z, x, y) => `https://tiles.mapterhorn.com/imagery/${z}/${x}/${y}.webp`,
  photo: (z, x, y) => `${PHOTO}&TILEMATRIX=EPSG:3857:${z}&TILEROW=${y}&TILECOL=${x}`,
  photoCz: (z, x, y) => `https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer/tile/${z}/${y}/${x}`,

  /** Does a tile touch the part of Czechia that can be seen from Poland? */
  inCzechia(z, x, y) {
    const n = 2 ** z;
    const lon = (u) => u * 360 - 180;
    // Between 49.3 and 51.1 degrees north, west of the Beskids.
    return lon((x + 1) / n) > 12 && lon(x / n) < 18.87 && (y + 1) / n > 0.3336 && y / n < 0.3425;
  },

  /** The address of vector tiles changes with every weekly build, so it is read from the service first. */
  async vector(z, x, y) {
    vectorTemplate ??= fetch('https://tiles.openfreemap.org/planet').then((res) => res.json()).then((json) => json.tiles[0]);
    vectorTemplate.catch(() => { vectorTemplate = null; });
    return (await vectorTemplate).replace('{z}', z).replace('{x}', x).replace('{y}', y);
  },
};

export const CREDITS = [
  ['Rzeźba terenu', 'Mapterhorn: GUGiK (Polska), ÚGKK SR (Słowacja), ČÚZK (Czechy), Copernicus', 'https://mapterhorn.com/attribution'],
  ['Zdjęcia lotnicze', 'GUGiK, geoportal.gov.pl; ČÚZK', 'https://www.geoportal.gov.pl'],
  ['Zdjęcia satelitarne', 'Mapterhorn, Copernicus Sentinel-2', 'https://mapterhorn.com/attribution'],
  ['Wysokości, dachy i wieże budynków, adresy', 'GUGiK (część wież: © autorzy OpenStreetMap)', 'https://www.geoportal.gov.pl/pl/dane/inne-dane/modele-3d-budynkow/'],
  ['Woda, lasy, budynki, nazwy', '© autorzy OpenStreetMap, OpenMapTiles, OpenFreeMap', 'https://www.openstreetmap.org/copyright'],
  ['Spis miejsc', 'GeoNames, CC BY 4.0', 'https://www.geonames.org'],
];
