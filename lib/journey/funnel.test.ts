import { describe, expect, it } from "vitest";
import {
  buildPreCaptureBand,
  buildStationBand,
  type PreCaptureCounts,
  type StationCounts,
} from "@/lib/journey/funnel";
import { JOURNEY_STATIONS, type JourneyStation } from "@/lib/journey/stations";

const zeros = () =>
  Object.fromEntries(JOURNEY_STATIONS.map((s) => [s, 0])) as Record<
    JourneyStation,
    number | null
  >;

const pre = (over: Partial<PreCaptureCounts> = {}): PreCaptureCounts => ({
  pageViews: 1000,
  calculations: 100,
  captures: 10,
  vatGate: 0,
  regionGate: 0,
  ...over,
});

describe("buildPreCaptureBand", () => {
  it("reports each stage against the previous one", () => {
    const rows = buildPreCaptureBand(pre());

    expect(rows.map((r) => r.count)).toEqual([1000, 100, 10]);
    expect(rows.map((r) => r.conversion)).toEqual([null, 10, 10]);
  });

  // An empty denominator is "no basis to compare", not 0%. Reporting it as a
  // failure condemns a step nobody took.
  it("reports no conversion when the previous stage is zero", () => {
    const rows = buildPreCaptureBand(pre({ pageViews: 0 }));

    expect(rows[1].conversion).toBeNull();
  });

  it("reports no conversion when either side is unknown", () => {
    const rows = buildPreCaptureBand(pre({ calculations: null }));

    expect(rows[1].conversion).toBeNull();
    expect(rows[2].conversion).toBeNull();
  });

  it("rounds to one decimal place", () => {
    const rows = buildPreCaptureBand(
      pre({ pageViews: 1449, calculations: 19 }),
    );

    expect(rows[1].conversion).toBe(1.3);
  });

  // Gates are refusals, not drop-offs, so they are never funnel stages.
  it("excludes the gates from the stage list", () => {
    const rows = buildPreCaptureBand(pre({ vatGate: 5, regionGate: 3 }));

    expect(rows).toHaveLength(3);
  });

  // Scaled against the largest stage, same as buildFunnel in lib/admin/funnel.ts.
  it("scales the largest stage to 100 and the rest proportionally", () => {
    const rows = buildPreCaptureBand(pre());

    expect(rows[0].widthPct).toBe(100);
    expect(rows[1].widthPct).toBe(10); // 100 / 1000 * 100
    expect(rows[2].widthPct).toBe(1); // 10 / 1000 * 100
  });

  // An unreadable count must never render as a zero-width bar's opposite (NaN).
  it("gives an unknown count a zero-width bar rather than NaN", () => {
    const rows = buildPreCaptureBand(pre({ calculations: null }));

    expect(rows[1].widthPct).toBe(0);
  });
});

describe("buildStationBand", () => {
  const counts = (over: Partial<StationCounts> = {}): StationCounts => ({
    reached: zeros(),
    completed: zeros(),
    ...over,
  });

  it("returns the four customer-visible stations in order", () => {
    const rows = buildStationBand(counts());

    expect(rows.map((r) => r.station)).toEqual([
      "estimate",
      "documents",
      "questions",
      "form",
    ]);
  });

  it("carries reached and completed side by side", () => {
    const rows = buildStationBand(
      counts({
        reached: { ...zeros(), documents: 5 },
        completed: { ...zeros(), documents: 2 },
      }),
    );
    const documents = rows.find((r) => r.station === "documents");

    expect(documents).toMatchObject({ reached: 5, completed: 2 });
  });

  // Deliberate: at N=2 a rate is noise. If this ever grows a `conversion` field,
  // that is a product decision, not a refactor.
  it("exposes no percentage at all", () => {
    const rows = buildStationBand(counts());

    expect(rows[0]).not.toHaveProperty("conversion");
  });

  // An unreadable table must stay distinguishable from an empty one, or the card
  // tells staff nobody reached a step when the truth is we could not tell.
  it("carries null through rather than flattening it to zero", () => {
    const rows = buildStationBand(
      counts({ reached: { ...zeros(), documents: null } }),
    );
    const documents = rows.find((r) => r.station === "documents");

    expect(documents?.reached).toBeNull();
    expect(documents?.completed).toBe(0);
  });
});
