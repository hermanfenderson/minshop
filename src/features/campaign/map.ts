/**
 * The supporters' map (R13, Mauro 2026-12-12): reading the point the admin
 * types when confirming a company. Pure.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

const inRange = (p: LatLng) => Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

/**
 * «40.9516, 17.3022», or a map link that carries the point: Google Maps
 * («…/@40.95,17.30,17z» or «?q=40.95,17.30»), OpenStreetMap («#map=18/40.95/17.30»
 * or «?mlat=…&mlon=…»). Null when there is no point in it.
 */
export function parseLatLng(raw: string): LatLng | null {
  const text = raw.trim();
  if (!text) return null;
  const num = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
  const patterns = [
    new RegExp(String.raw`^${num}\s*[,;\s]\s*${num}$`),
    new RegExp(String.raw`@${num},${num}`),
    new RegExp(String.raw`[?&](?:q|query|ll)=${num},${num}`),
    new RegExp(String.raw`#map=\d+/${num}/${num}`),
    new RegExp(String.raw`[?&]mlat=${num}&mlon=${num}`),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const p = { lat: Number(m[1]), lng: Number(m[2]) };
      if (Number.isFinite(p.lat) && Number.isFinite(p.lng) && inRange(p)) return p;
    }
  }
  return null;
}
