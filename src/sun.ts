/**
 * Sunrise and sunset for a latitude/longitude and calendar day, computed locally from the NOAA
 * solar equations (no network, no extra dependency). Times are returned as local Date objects for
 * the date passed in.
 */

export type SunTimes = {
  sunrise: Date | null;
  sunset: Date | null;
  /** Set when the sun does not cross the horizon that day. */
  polar: "day" | "night" | null;
};

const RAD = Math.PI / 180;
const ZENITH = 90.833; // official sunrise/sunset: centre of the sun 0.833° below the horizon

function dayOfYear(y: number, m: number, d: number): number {
  return Math.floor((Date.UTC(y, m, d) - Date.UTC(y, 0, 0)) / 86400000);
}

type Event = { hours: number | null; polar: "day" | "night" | null };

/** UTC hours (0..24) of sunrise or sunset for day number `n`, or the polar state. */
function eventHours(n: number, lat: number, lon: number, sunrise: boolean): Event {
  const lngHour = lon / 15;
  const t = n + ((sunrise ? 6 : 18) - lngHour) / 24;

  // Sun's mean anomaly, true longitude and right ascension.
  const M = 0.9856 * t - 3.289;
  let L = M + 1.916 * Math.sin(M * RAD) + 0.020 * Math.sin(2 * M * RAD) + 282.634;
  L = ((L % 360) + 360) % 360;
  let RA = Math.atan(0.91764 * Math.tan(L * RAD)) / RAD;
  RA = ((RA % 360) + 360) % 360;
  RA = (RA + (Math.floor(L / 90) - Math.floor(RA / 90)) * 90) / 15;

  // Sun's declination.
  const sinDec = 0.39782 * Math.sin(L * RAD);
  const cosDec = Math.cos(Math.asin(sinDec));

  // Hour angle: out of range means the sun stays up or stays down all day.
  const cosH =
    (Math.cos(ZENITH * RAD) - sinDec * Math.sin(lat * RAD)) /
    (cosDec * Math.cos(lat * RAD));
  if (cosH > 1) return { hours: null, polar: "night" };
  if (cosH < -1) return { hours: null, polar: "day" };

  const H = (sunrise ? 360 - Math.acos(cosH) / RAD : Math.acos(cosH) / RAD) / 15;
  const T = H + RA - 0.06571 * t - 6.622;
  return { hours: (((T - lngHour) % 24) + 24) % 24, polar: null };
}

export function sunTimes(date: Date, lat: number, lon: number): SunTimes {
  const y = date.getFullYear();
  const m = date.getMonth();
  const d = date.getDate();

  // Use the UTC calendar date of local noon: that is the solar day the location actually sees.
  const noon = new Date(y, m, d, 12, 0, 0, 0);
  const uy = noon.getUTCFullYear();
  const um = noon.getUTCMonth();
  const ud = noon.getUTCDate();
  const n = dayOfYear(uy, um, ud);
  const base = Date.UTC(uy, um, ud);
  const target = Date.UTC(y, m, d);

  const toLocalDate = (hours: number | null): Date | null => {
    if (hours === null) return null;
    let t = base + hours * 3600000;
    // Far-east / far-west zones can land on the neighbouring local day; snap it back.
    for (let i = 0; i < 2; i++) {
      const c = new Date(t);
      const diff = Math.round(
        (target - Date.UTC(c.getFullYear(), c.getMonth(), c.getDate())) / 86400000
      );
      if (diff === 0) break;
      t += diff * 86400000;
    }
    return new Date(t);
  };

  const rise = eventHours(n, lat, lon, true);
  const set = eventHours(n, lat, lon, false);
  return {
    sunrise: toLocalDate(rise.hours),
    sunset: toLocalDate(set.hours),
    polar: rise.polar ?? set.polar,
  };
}
