/**
 * Unit tests for formatDuration (minutes to human-readable string).
 */

import { formatDuration } from "../../lib/formatDuration";

describe("formatDuration", () => {
  it("returns 0m for zero or negative", () => {
    expect(formatDuration(0)).toBe("0m");
    expect(formatDuration(-1)).toBe("0m");
  });

  it("returns minutes only when under 60", () => {
    expect(formatDuration(1)).toBe("1m");
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(59)).toBe("59m");
  });

  it("returns hours only when exactly 60 or multiple of 60", () => {
    expect(formatDuration(60)).toBe("1h");
    expect(formatDuration(120)).toBe("2h");
  });

  it("returns hours and minutes for mixed duration", () => {
    expect(formatDuration(61)).toBe("1h 1m");
    expect(formatDuration(200)).toBe("3h 20m");
    expect(formatDuration(90)).toBe("1h 30m");
  });
});
