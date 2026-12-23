// From the Polish grid PL-1992 (EPSG:2180) to degrees: inverse transverse Mercator on GRS80,
// Krüger series, good to well below a millimetre inside Poland.
const A = 6378137;
const F = 1 / 298.257222101;
const N = F / (2 - F);
const R = (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64);
const BETA = [N / 2 - (2 / 3) * N ** 2 + (37 / 96) * N ** 3, N ** 2 / 48 + N ** 3 / 15, (17 / 480) * N ** 3];
const DELTA = [2 * N - (2 / 3) * N ** 2 - 2 * N ** 3, (7 / 3) * N ** 2 - (8 / 5) * N ** 3, (56 / 15) * N ** 3];

export function fromPl1992(easting, northing) {
  const xi = (northing + 5300000) / (0.9993 * R);
  const eta = (easting - 500000) / (0.9993 * R);
  let x = xi;
  let e = eta;
  BETA.forEach((b, i) => {
    const k = 2 * (i + 1);
    x -= b * Math.sin(k * xi) * Math.cosh(k * eta);
    e -= b * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  const chi = Math.asin(Math.sin(x) / Math.cosh(e));
  const lat = DELTA.reduce((s, d, i) => s + d * Math.sin(2 * (i + 1) * chi), chi);
  return { lon: 19 + (Math.atan2(Math.sinh(e), Math.cos(x)) * 180) / Math.PI, lat: (lat * 180) / Math.PI };
}
