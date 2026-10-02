import { describe, expect, it } from "vitest";
import { buildFunnel, type FunnelCounts } from "./funnel";

function counts(over: Partial<FunnelCounts> = {}): FunnelCounts {
  return { leads: 0, docs: 0, declaration: 0, paid: 0, ...over };
}

describe("buildFunnel", () => {
  it("uses only stages proven by records", () => {
    expect(buildFunnel(counts()).map((stage) => stage.key)).toEqual([
      "leads",
      "docs",
      "declaration",
      "paid",
    ]);
  });

  it("computes stage ratios without inventing cohort retention", () => {
    const stages = buildFunnel(
      counts({ leads: 23, docs: 5, declaration: 4, paid: 0 }),
    );
    const by = Object.fromEntries(stages.map((stage) => [stage.key, stage]));
    expect(by.leads.conversion).toBeNull();
    expect(by.docs.conversion).toBe(21.7);
    expect(by.declaration.conversion).toBe(80);
    expect(by.paid.conversion).toBe(0);
    expect(by.docs.widthPct).toBe(21.7);
  });

  it("keeps unknown counts distinct from zero and shows out-of-order stages", () => {
    const unknown = buildFunnel(
      counts({ leads: 10, docs: null, declaration: 3 }),
    );
    expect(unknown[1].conversion).toBeNull();
    expect(unknown[2].conversion).toBeNull();

    const outOfOrder = buildFunnel(
      counts({ leads: 10, docs: 2, declaration: 5 }),
    );
    expect(outOfOrder[2].conversion).toBe(250);
    expect(outOfOrder[2].widthPct).toBe(50);
  });

  it("handles all reads being unavailable", () => {
    for (const stage of buildFunnel({
      leads: null,
      docs: null,
      declaration: null,
      paid: null,
    })) {
      expect(stage.count).toBeNull();
      expect(stage.conversion).toBeNull();
      expect(stage.widthPct).toBe(0);
    }
  });
});
