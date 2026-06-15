/**
 * Distance formatting with support for metric (m, km) and imperial (ft, mi).
 * Used with UserSettingsContext.distanceUnit so the app respects the user's preference.
 */

export type DistanceUnit = "metric" | "imperial";

const M_PER_KM = 1000;
const M_PER_MI = 1609.344;
const M_PER_FT = 0.3048;

/**
 * Format a distance given in meters for display. Uses unit preference (metric or imperial).
 */
export function formatDistanceFromMeters(meters: number, unit: DistanceUnit): string {
  if (unit === "imperial") {
    if (meters < M_PER_MI) {
      const ft = Math.round(meters / M_PER_FT);
      return `${ft} ft`;
    }
    const mi = meters / M_PER_MI;
    return mi >= 10 ? `${Math.round(mi)} mi` : `${mi.toFixed(1)} mi`;
  }
  if (meters < M_PER_KM) {
    return `${Math.round(meters)} m`;
  }
  if (meters >= 100000) {
    return `${Math.round(meters / M_PER_KM)} km`;
  }
  return `${(meters / M_PER_KM).toFixed(2)} km`;
}

/**
 * Format a distance given in kilometers for display. Uses unit preference (metric or imperial).
 */
export function formatDistanceFromKm(distanceKm: number, unit: DistanceUnit): string {
  return formatDistanceFromMeters(distanceKm * M_PER_KM, unit);
}

/** Format a number to at most 3 significant digits for display, without exponent notation. */
function toThreeSigFigs(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  const value = Number(n.toPrecision(3));
  if (value >= 100) return value.toFixed(0);
  if (value >= 10) return value.toFixed(1);
  if (value >= 1) return value.toFixed(2);
  if (value >= 0.1) return value.toFixed(2);
  return value.toPrecision(3);
}

/**
 * Format distance for search results: at most 3 significant digits to avoid long text
 * (e.g. 1.94 km, 22.4 km instead of 22.43 km).
 */
export function formatDistanceFromKmShortDisplay(
  distanceKm: number,
  unit: DistanceUnit,
): string {
  const meters = distanceKm * M_PER_KM;
  if (unit === "imperial") {
    if (meters < M_PER_MI) {
      const ft = meters / M_PER_FT;
      return `${toThreeSigFigs(ft)} ft`;
    }
    const mi = meters / M_PER_MI;
    return `${toThreeSigFigs(mi)} mi`;
  }
  if (meters < M_PER_KM) {
    return `${Math.round(meters)} m`;
  }
  return `${toThreeSigFigs(distanceKm)} km`;
}

/** Arrival radius presets in meters (10, 25, 50). Used for compass "You have arrived" threshold. */
export type ArrivalRadiusMetersDisplay = 10 | 25 | 50;

/**
 * Format arrival radius for display. Uses round imperial numbers (30, 75, 150 ft) instead of
 * exact conversions (33, 82, 164 ft) so the preference reads naturally. Stored value stays in meters.
 */
export function formatArrivalRadiusForDisplay(
  meters: ArrivalRadiusMetersDisplay,
  unit: DistanceUnit,
): string {
  if (unit === "imperial") {
    const labels: Record<ArrivalRadiusMetersDisplay, string> = {
      10: "30 ft",
      25: "75 ft",
      50: "150 ft",
    };
    return labels[meters];
  }
  return `${meters} m`;
}

/** Earth radius in meters for Haversine formula. */
const EARTH_RADIUS_M = 6371000;

/**
 * Distance in meters between two WGS84 coordinates (Haversine).
 * Used for segment and user-to-place/stop distance in navigation.
 */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/** True if two WGS84 points are within maxMeters (default ~15m). */
export function coordsWithinMeters(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
  maxMeters = 15,
): boolean {
  return haversineMeters(a.lat, a.lon, b.lat, b.lon) <= maxMeters;
}

/**
 * Destination point from (lat, lon) given bearing in degrees and distance in meters (WGS84).
 * Used for direction beam overlay (wedge tip and sides).
 */
export function destinationPoint(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceM: number,
): { latitude: number; longitude: number } {
  const R = EARTH_RADIUS_M;
  const brng = (bearingDeg * Math.PI) / 180;
  const lat1Rad = (lat * Math.PI) / 180;
  const lon1Rad = (lon * Math.PI) / 180;
  const lat2Rad = Math.asin(
    Math.sin(lat1Rad) * Math.cos(distanceM / R) +
      Math.cos(lat1Rad) * Math.sin(distanceM / R) * Math.cos(brng),
  );
  const lon2Rad =
    lon1Rad +
    Math.atan2(
      Math.sin(brng) * Math.sin(distanceM / R) * Math.cos(lat1Rad),
      Math.cos(distanceM / R) - Math.sin(lat1Rad) * Math.sin(lat2Rad),
    );
  return {
    latitude: (lat2Rad * 180) / Math.PI,
    longitude: (lon2Rad * 180) / Math.PI,
  };
}

/** Typical walking speed: meters per second (~5 km/h). */
const WALKING_SPEED_M_PER_S = 5000 / 3600;

/** Localized strings for walking time. Pass translations.duration for i18n. */
export interface DurationStrings {
  under1Min: string;
  oneMin: string;
  minutes: string;
  hoursOnly: string;
  hoursAndMinutes: string;
}

const DEFAULT_DURATION_STRINGS: DurationStrings = {
  under1Min: "< 1 min",
  oneMin: "1 min",
  minutes: "{count} min",
  hoursOnly: "{hours} h",
  hoursAndMinutes: "{hours} h {minutes} min",
};

/**
 * Walking time for a given distance in meters (assumes ~5 km/h).
 * Returns a short label: under 60 min e.g. "1 min" / "15 min"; 60+ min as "1 h 15 min" or "2 h".
 * Pass translations.duration for localized output.
 */
export function formatWalkingTimeMinutes(
  distanceMeters: number,
  strings: DurationStrings = DEFAULT_DURATION_STRINGS,
): string {
  const minutes = distanceMeters / (WALKING_SPEED_M_PER_S * 60);
  return formatDurationMinutes(minutes, strings);
}

/**
 * Duration label from walking duration in seconds (same formatting as distance-based estimates).
 * Callers pass seconds already computed for their model (e.g. effective-walk + buffer on compass).
 */
export function formatWalkingTimeSeconds(
  durationSeconds: number,
  strings: DurationStrings = DEFAULT_DURATION_STRINGS,
): string {
  const minutes = durationSeconds / 60;
  return formatDurationMinutes(minutes, strings);
}

function formatDurationMinutes(
  minutes: number,
  strings: DurationStrings,
): string {
  if (minutes < 1) return strings.under1Min;
  const rounded = Math.round(minutes);
  if (rounded < 60) {
    if (rounded === 1) return strings.oneMin;
    return strings.minutes.replace("{count}", String(rounded));
  }
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (mins === 0) return strings.hoursOnly.replace("{hours}", String(hours));
  return strings.hoursAndMinutes
    .replace("{hours}", String(hours))
    .replace("{minutes}", String(mins));
}

/**
 * Consecutive segment distances in meters between points (haversine). Length is points.length - 1; empty if points.length < 2.
 */
export function segmentDistancesFromPoints(
  points: { lat: number; lon: number }[],
): number[] {
  if (points.length < 2) return [];
  const out: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a && b) out.push(haversineMeters(a.lat, a.lon, b.lat, b.lon));
  }
  return out;
}

/**
 * Total estimated walking time from an array of segment distances (e.g. from segmentDistancesFromPoints or stopDistanceInfo). Returns null when there are no segments.
 */
export function formatTotalWalkingTimeFromSegmentMeters(
  segmentMeters: number[],
  strings: DurationStrings,
): string | null {
  if (segmentMeters.length === 0) return null;
  const totalM = segmentMeters.reduce((sum, m) => sum + m, 0);
  return formatWalkingTimeMinutes(totalM, strings);
}

/** Stop with lat/lon (Stop/Target) or latitude/longitude (PlaceWithPhotos). */
type StopWithCoords =
  | { lat: number; lon: number }
  | { latitude: number; longitude: number };

function getStopLatLon(stop: StopWithCoords): { lat: number; lon: number } {
  if ("lat" in stop && "lon" in stop) return { lat: stop.lat, lon: stop.lon };
  return { lat: stop.latitude, lon: stop.longitude };
}

/**
 * Reorder stops in a logical proximity chain: first stop is closest to the user,
 * each next stop is closest to the previous one. Uses greedy nearest-neighbor.
 * Supports both lat/lon (Stop/Target) and latitude/longitude (PlaceWithPhotos).
 */
export function sortStopsByDistanceFromUser<T extends StopWithCoords>(
  stops: T[],
  userLat: number,
  userLon: number,
): T[] {
  if (stops.length <= 1) return [...stops];
  const result: T[] = [];
  let remaining = [...stops];
  let currentLat = userLat;
  let currentLon = userLon;
  while (remaining.length > 0) {
    let nearestIdx = 0;
    let nearestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const stop = remaining[i]!;
      const { lat, lon } = getStopLatLon(stop);
      const d = haversineMeters(currentLat, currentLon, lat, lon);
      if (d < nearestDist) {
        nearestDist = d;
        nearestIdx = i;
      }
    }
    const chosen = remaining[nearestIdx]!;
    result.push(chosen);
    const { lat, lon } = getStopLatLon(chosen);
    currentLat = lat;
    currentLon = lon;
    remaining = remaining.filter((_, i) => i !== nearestIdx);
  }
  return result;
}
