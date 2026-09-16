import { describe, expect, it } from "vitest";
import { dedupeCandidateLines } from "./dedupe-lines";
import type { CandidateLine } from "./types";

const line = (
  date: string,
  description: string,
  moneyOutPence: number,
  sourceFileIndex: number | null = null,
): CandidateLine => ({
  date,
  description,
  moneyOutPence: moneyOutPence as CandidateLine["moneyOutPence"],
  sourceFileIndex,
});

describe("dedupeCandidateLines", () => {
  it("keeps one copy of the same payment sent twice", () => {
    const out = dedupeCandidateLines([
      line("2025-06-01", "SCREWFIX 1234", 4200, 0),
      line("2025-06-01", "SCREWFIX 1234", 4200, null),
    ]);
    expect(out).toHaveLength(1);
    // The FIRST wins, and the caller orders the newest batch first, so the
    // surviving line is the one whose sourceFileIndex can still be resolved.
    expect(out[0].sourceFileIndex).toBe(0);
  });

  it("keeps two genuinely different payments", () => {
    const out = dedupeCandidateLines([
      line("2025-06-01", "SCREWFIX 1234", 4200),
      line("2025-06-02", "SCREWFIX 1234", 4200),
      line("2025-06-01", "SCREWFIX 1234", 4300),
      line("2025-06-01", "TOOLSTATION 99", 4200),
    ]);
    expect(out).toHaveLength(4);
  });

  it("treats descriptions differing only in case and spacing as the same payment", () => {
    // The same statement re-sent can be transcribed with different whitespace
    // by a second parse run; a dedupe that missed that would double-count the
    // whole re-upload, which is the failure this function exists to prevent.
    const out = dedupeCandidateLines([
      line("2025-06-01", "SCREWFIX  1234", 4200),
      line("2025-06-01", "screwfix 1234", 4200),
    ]);
    expect(out).toHaveLength(1);
  });

  it("is a no-op on an empty list", () => {
    expect(dedupeCandidateLines([])).toEqual([]);
  });
});
