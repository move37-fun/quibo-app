/**
 * Unit tests for distance formatting and Haversine helpers.
 */

import type { DurationStrings } from "../../lib/distance";
import {
  formatDistanceFromMeters,
  formatDistanceFromKm,
  formatDistanceFromKmShortDisplay,
  formatArrivalRadiusForDisplay,
  haversineMeters,
  segmentDistancesFromPoints,
  formatWalkingTimeMinutes,
  formatWalkingTimeSeconds,
  formatTotalWalkingTimeFromSegmentMeters,
  destinationPoint,
  sortStopsByDistanceFromUser,
} from "../../lib/distance";

// ~5 km/h: 1 min walking ≈ 83.33 m, 15 min ≈ 1250 m, 60 min = 5000 m, 90 min = 7500 m.
const M_PER_MIN_WALKING = (5000 / 3600) * 60;

describe("formatDistanceFromMeters", () => {
  it("formats metric: meters when under 1 km", () => {
    expect(formatDistanceFromMeters(500, "metric")).toBe("500 m");
    expect(formatDistanceFromMeters(0, "metric")).toBe("0 m");
  });

  it("formats metric: km with two decimals when under 100 km", () => {
    expect(formatDistanceFromMeters(1500, "metric")).toBe("1.50 km");
    expect(formatDistanceFromMeters(10000, "metric")).toBe("10.00 km");
  });

  it("formats metric: rounded km when 100 km or more", () => {
    expect(formatDistanceFromMeters(100000, "metric")).toBe("100 km");
    expect(formatDistanceFromMeters(150000, "metric")).toBe("150 km");
  });

  it("formats imperial: feet when under 1 mile", () => {
    expect(formatDistanceFromMeters(304.8, "imperial")).toBe("1000 ft");
  });

  it("formats imperial: miles with one decimal when under 10 mi", () => {
    expect(formatDistanceFromMeters(1609.344, "imperial")).toBe("1.0 mi");
  });

  it("formats imperial: rounded miles when 10 mi or more", () => {
    expect(formatDistanceFromMeters(16093.44, "imperial")).toBe("10 mi");
  });
});

describe("formatDistanceFromKm", () => {
  it("delegates to formatDistanceFromMeters with correct conversion", () => {
    expect(formatDistanceFromKm(1, "metric")).toBe("1.00 km");
    expect(formatDistanceFromKm(1.5, "metric")).toBe("1.50 km");
    expect(formatDistanceFromKm(0.5, "metric")).toBe("500 m");
  });
});

describe("formatDistanceFromKmShortDisplay", () => {
  it("formats metric with at most 3 significant figures for km", () => {
    expect(formatDistanceFromKmShortDisplay(0.5, "metric")).toBe("500 m");
    expect(formatDistanceFromKmShortDisplay(1.94, "metric")).toBe("1.94 km");
  });

  it("formats imperial with short display", () => {
    expect(formatDistanceFromKmShortDisplay(0.001, "imperial")).toMatch(/\d+ ft/);
    // 1 km is under 1 mile so displays as ft; 2 km is over 1 mile so displays as mi
    expect(formatDistanceFromKmShortDisplay(1, "imperial")).toMatch(/\d+ ft/);
    expect(formatDistanceFromKmShortDisplay(2, "imperial")).toMatch(/\d+ mi/);
  });
});

describe("formatArrivalRadiusForDisplay", () => {
  it("returns metric meters for 10, 25, 50", () => {
    expect(formatArrivalRadiusForDisplay(10, "metric")).toBe("10 m");
    expect(formatArrivalRadiusForDisplay(25, "metric")).toBe("25 m");
    expect(formatArrivalRadiusForDisplay(50, "metric")).toBe("50 m");
  });

  it("returns imperial ft labels for 10, 25, 50", () => {
    expect(formatArrivalRadiusForDisplay(10, "imperial")).toBe("30 ft");
    expect(formatArrivalRadiusForDisplay(25, "imperial")).toBe("75 ft");
    expect(formatArrivalRadiusForDisplay(50, "imperial")).toBe("150 ft");
  });
});

describe("haversineMeters", () => {
  it("returns 0 for same point", () => {
    expect(haversineMeters(40, -73, 40, -73)).toBe(0);
  });

  it("returns positive distance for distinct points", () => {
    const d = haversineMeters(40, -74, 41, -73);
    expect(d).toBeGreaterThan(0);
    expect(Number.isFinite(d)).toBe(true);
  });
});

describe("segmentDistancesFromPoints", () => {
  it("returns empty array for fewer than 2 points", () => {
    expect(segmentDistancesFromPoints([])).toEqual([]);
    expect(segmentDistancesFromPoints([{ lat: 40, lon: -73 }])).toEqual([]);
  });

  it("returns one segment distance for two points", () => {
    const segs = segmentDistancesFromPoints([
      { lat: 40, lon: -74 },
      { lat: 41, lon: -73 },
    ]);
    expect(segs).toHaveLength(1);
    expect(segs[0]).toBeGreaterThan(0);
  });
});

describe("formatWalkingTimeMinutes", () => {
  it("returns under1Min for distance 0 or very small", () => {
    expect(formatWalkingTimeMinutes(0)).toBe("< 1 min");
    expect(formatWalkingTimeMinutes(1)).toBe("< 1 min");
  });

  it("returns oneMin for distance that yields 1 minute", () => {
    const distance1Min = M_PER_MIN_WALKING;
    expect(formatWalkingTimeMinutes(distance1Min)).toBe("1 min");
  });

  it("returns minutes string with count for multiple minutes under 60", () => {
    const distance15Min = 15 * M_PER_MIN_WALKING;
    expect(formatWalkingTimeMinutes(distance15Min)).toBe("15 min");
  });

  it("returns hoursOnly for exactly 60 minutes", () => {
    const distance60Min = 60 * M_PER_MIN_WALKING;
    expect(formatWalkingTimeMinutes(distance60Min)).toBe("1 h");
  });

  it("returns hoursAndMinutes for 90 minutes", () => {
    const distance90Min = 90 * M_PER_MIN_WALKING;
    expect(formatWalkingTimeMinutes(distance90Min)).toBe("1 h 30 min");
  });

  it("uses custom DurationStrings when provided", () => {
    const custom: DurationStrings = {
      under1Min: "< 1 min (custom)",
      oneMin: "1 min (custom)",
      minutes: "{count} min (custom)",
      hoursOnly: "{hours} h (custom)",
      hoursAndMinutes: "{hours} h {minutes} min (custom)",
    };
    expect(formatWalkingTimeMinutes(0, custom)).toBe("< 1 min (custom)");
    expect(formatWalkingTimeMinutes(M_PER_MIN_WALKING, custom)).toBe(
      "1 min (custom)",
    );
    expect(formatWalkingTimeMinutes(15 * M_PER_MIN_WALKING, custom)).toBe(
      "15 min (custom)",
    );
    expect(formatWalkingTimeMinutes(60 * M_PER_MIN_WALKING, custom)).toBe(
      "1 h (custom)",
    );
    expect(formatWalkingTimeMinutes(90 * M_PER_MIN_WALKING, custom)).toBe(
      "1 h 30 min (custom)",
    );
  });
});

describe("formatWalkingTimeSeconds", () => {
  it("formats seconds using same labels as minute-based formatter", () => {
    expect(formatWalkingTimeSeconds(30)).toBe("< 1 min");
    expect(formatWalkingTimeSeconds(60)).toBe("1 min");
    expect(formatWalkingTimeSeconds(15 * 60)).toBe("15 min");
    expect(formatWalkingTimeSeconds(60 * 60)).toBe("1 h");
    expect(formatWalkingTimeSeconds(90 * 60)).toBe("1 h 30 min");
  });
});

describe("formatTotalWalkingTimeFromSegmentMeters", () => {
  const strings: DurationStrings = {
    under1Min: "< 1 min",
    oneMin: "1 min",
    minutes: "{count} min",
    hoursOnly: "{hours} h",
    hoursAndMinutes: "{hours} h {minutes} min",
  };

  it("returns null for empty array", () => {
    expect(formatTotalWalkingTimeFromSegmentMeters([], strings)).toBeNull();
  });

  it("returns same as formatWalkingTimeMinutes for single segment", () => {
    const oneSegment = [M_PER_MIN_WALKING];
    expect(
      formatTotalWalkingTimeFromSegmentMeters(oneSegment, strings),
    ).toBe("1 min");
  });

  it("returns sum of segment times for multiple segments", () => {
    const segments = [
      M_PER_MIN_WALKING,
      M_PER_MIN_WALKING,
      15 * M_PER_MIN_WALKING,
    ];
    const total = segments[0]! + segments[1]! + segments[2]!;
    expect(
      formatTotalWalkingTimeFromSegmentMeters(segments, strings),
    ).toBe(formatWalkingTimeMinutes(total, strings));
  });
});

describe("destinationPoint", () => {
  it("returns input point when distance is 0", () => {
    const result = destinationPoint(40, -73, 0, 0);
    expect(result.latitude).toBeCloseTo(40, 5);
    expect(result.longitude).toBeCloseTo(-73, 5);
  });

  it("returns finite lat/lon for non-zero bearing and distance", () => {
    const result = destinationPoint(40, -73, 0, 1000);
    expect(result).toHaveProperty("latitude");
    expect(result).toHaveProperty("longitude");
    expect(Number.isFinite(result.latitude)).toBe(true);
    expect(Number.isFinite(result.longitude)).toBe(true);
    // Bearing 0 = north: latitude should increase (northern hemisphere).
    expect(result.latitude).toBeGreaterThan(40);
  });
});

describe("sortStopsByDistanceFromUser", () => {
  const userLat = 40;
  const userLon = -73;

  it("returns empty array for empty input", () => {
    expect(sortStopsByDistanceFromUser([], userLat, userLon)).toEqual([]);
  });

  it("returns same array for single stop", () => {
    const stops = [{ id: "a", lat: 41, lon: -74 }];
    expect(sortStopsByDistanceFromUser(stops, userLat, userLon)).toEqual(
      stops,
    );
  });

  it("orders by proximity chain: first closest to user, each next closest to previous", () => {
    const far = { id: "far", lat: 48.8584, lon: 2.2945 }; // Paris
    const near = { id: "near", lat: 40.01, lon: -73.01 }; // ~1.5 km from user
    const mid = { id: "mid", lat: 41, lon: -74 }; // ~150 km
    const sorted = sortStopsByDistanceFromUser(
      [far, near, mid],
      userLat,
      userLon,
    );
    expect(sorted.map((s) => s.id)).toEqual(["near", "mid", "far"]);
  });

  it("sorts stops with latitude/longitude (PlaceWithPhotos shape)", () => {
    const far = { id: "far", latitude: 48.8584, longitude: 2.2945 };
    const near = { id: "near", latitude: 40.01, longitude: -73.01 };
    const sorted = sortStopsByDistanceFromUser(
      [far, near],
      userLat,
      userLon,
    );
    expect(sorted.map((s) => s.id)).toEqual(["near", "far"]);
  });

  it("builds chain when next stop is chosen from previous (not from user)", () => {
    // User at (40,-73). A far, B and C form a cluster. Simple "distance from user" would put
    // B first (closest to user); chain puts B first, then C (closest to B), then A.
    const userLat = 40;
    const userLon = -73;
    const a = { id: "a", lat: 48.8584, lon: 2.2945 }; // Paris, far
    const b = { id: "b", lat: 40.01, lon: -73.01 }; // ~1.5 km from user
    const c = { id: "c", lat: 40.02, lon: -73.02 }; // closer to B than to user
    const sorted = sortStopsByDistanceFromUser([a, b, c], userLat, userLon);
    expect(sorted.map((s) => s.id)).toEqual(["b", "c", "a"]);
  });

  it("preserves order for equal distances (picks first when tied)", () => {
    const a = { id: "a", lat: userLat, lon: userLon };
    const b = { id: "b", lat: userLat, lon: userLon };
    const sorted = sortStopsByDistanceFromUser([a, b], userLat, userLon);
    expect(sorted.map((s) => s.id)).toEqual(["a", "b"]);
  });
});
