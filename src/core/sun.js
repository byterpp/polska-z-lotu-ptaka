// Position of the sun for a place and time, after the NOAA solar calculator (good to about 0.02 degrees).
const RAD = Math.PI / 180;
const sin = (d) => Math.sin(d * RAD);
const cos = (d) => Math.cos(d * RAD);

/** Azimuth (degrees clockwise from north) and elevation (degrees, with refraction) of the sun. */
export function sunPosition(time, lon, lat) {
  const day = time / 86400000 + 2440587.5;
  const t = (day - 2451545) / 36525;
  const meanLon = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const anomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const centre = sin(anomaly) * (1.914602 - t * (0.004817 + 0.000014 * t)) + sin(2 * anomaly) * (0.019993 - 0.000101 * t) + sin(3 * anomaly) * 0.000289;
  const node = 125.04 - 1934.136 * t;
  const apparent = meanLon + centre - 0.00569 - 0.00478 * sin(node);
  const tilt = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * cos(node);
  const declination = Math.asin(sin(tilt) * sin(apparent)) / RAD;
  const y = Math.tan((tilt / 2) * RAD) ** 2;
  const equation = 4 / RAD * (y * sin(2 * meanLon) - 2 * eccentricity * sin(anomaly) + 4 * eccentricity * y * sin(anomaly) * cos(2 * meanLon)
    - 0.5 * y * y * sin(4 * meanLon) - 1.25 * eccentricity ** 2 * sin(2 * anomaly));
  const minutes = (((time / 60000) % 1440) + 1440) % 1440;
  const hour = (minutes + equation + 4 * lon) / 4 - 180;

  const up = sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hour);
  const east = -cos(declination) * sin(hour);
  const north = cos(lat) * sin(declination) - sin(lat) * cos(declination) * cos(hour);
  const geometric = Math.asin(Math.min(1, Math.max(-1, up))) / RAD;
  return { azimuth: (Math.atan2(east, north) / RAD + 360) % 360, elevation: geometric + refraction(geometric) };
}

/** Air lifts the image of a low sun by about half a degree. */
function refraction(e) {
  if (e > 85) return 0;
  const tan = Math.tan(e * RAD);
  if (e > 5) return (58.1 / tan - 0.07 / tan ** 3 + 0.000086 / tan ** 5) / 3600;
  if (e > -0.575) return (1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)))) / 3600;
  return -20.774 / tan / 3600;
}

/** Time (ms) when the upper edge of the sun appears over a flat horizon on a day given as YYYY-MM-DD. */
export function sunrise(date, lon, lat) {
  const noon = Date.parse(`${date}T12:00:00Z`) - lon * 240000;
  let lo = noon - 12 * 3600000;
  let hi = noon;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (sunPosition(mid, lon, lat).elevation > -0.2666) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Unit vector towards the sun in the local frame. */
export function sunVector({ azimuth, elevation }) {
  return { x: sin(azimuth) * cos(elevation), y: sin(elevation), z: -cos(azimuth) * cos(elevation) };
}

const clock = new Intl.DateTimeFormat('pl-PL', { hour: 'numeric', minute: '2-digit', timeZone: 'Europe/Warsaw' });
const dayName = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', timeZone: 'Europe/Warsaw' });
export const clockText = (time) => clock.format(time);
export const dayText = (time) => dayName.format(time);
