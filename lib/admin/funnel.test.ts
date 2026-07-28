import { describe, expect, it } from "vitest";
import {
  buildFunnel,
  FILED_LEAD_STATUSES,
  type FunnelCounts,
  isBeforeDocsReceived,
} from "./funnel";
import { isLeadStatus, LEAD_STATUSES } from "./lead-status";

/** Convenience: every stage 0 unless overridden. */
function counts(over: Partial<FunnelCounts> = {}): FunnelCounts {
  return { leads: 0, docs: 0, declaration: 0, filed: 0, paid: 0, ...over };
}

describe("buildFunnel", () => {
  it("returns the five stages in pipeline order with their provenance", () => {
    const stages = buildFunnel(counts());
    expect(stages.map((s) => s.key)).toEqual([
      "leads",
      "docs",
      "declaration",
      "filed",
      "paid",
    ]);
    // Only "filed" is asserted by an admin rather than proven by a row.
    expect(
      stages.filter((s) => s.source === "status").map((s) => s.key),
    ).toEqual(["filed"]);
  });

  it("never reports a conversion for the first stage", () => {
    expect(buildFunnel(counts({ leads: 10 }))[0].conversion).toBeNull();
  });

  it("computes the measured quibo-test shape", () => {
    // The real numbers this feature was built against: 23 leads, 5 with docs,
    // 4 declarations, nothing filed or paid.
    const stages = buildFunnel(
      counts({ leads: 23, docs: 5, declaration: 4, filed: 0, paid: 0 }),
    );
    const by = Object.fromEntries(stages.map((s) => [s.key, s]));

    expect(by.leads.count).toBe(23);
    expect(by.docs.conversion).toBe(21.7); // 5/23
    expect(by.declaration.conversion).toBe(80); // 4/5
    expect(by.filed.conversion).toBe(0); // 0/4 — a real zero, not "unknown"
    // Previous stage is 0, so there is no basis to compare.
    expect(by.paid.conversion).toBeNull();

    // Widths scale against the largest stage (leads).
    expect(by.leads.widthPct).toBe(100);
    expect(by.docs.widthPct).toBe(21.7);
    expect(by.declaration.widthPct).toBe(17.4);
    expect(by.paid.widthPct).toBe(0);
  });

  it("treats a zero previous stage as 'no basis', not 0%", () => {
    // Distinguishing these matters: 0% claims we measured a total drop-off.
    const stages = buildFunnel(counts({ leads: 0, docs: 0 }));
    expect(stages[1].conversion).toBeNull();
  });

  it("reports an out-of-order stage honestly instead of clamping", () => {
    // A declaration can exist without a doc upload, so declaration > docs is real
    // data, not corruption. It must surface as >100% rather than being capped.
    const stages = buildFunnel(counts({ leads: 10, docs: 2, declaration: 5 }));
    const by = Object.fromEntries(stages.map((s) => [s.key, s]));
    expect(by.declaration.conversion).toBe(250);
    // Widths stay inside the track because they scale against the max stage.
    expect(by.leads.widthPct).toBe(100);
    expect(by.declaration.widthPct).toBe(50);
    for (const s of stages) {
      expect(s.widthPct).toBeLessThanOrEqual(100);
    }
  });

  it("keeps bars inside the track even when a later stage is the largest", () => {
    const stages = buildFunnel(counts({ leads: 2, docs: 8 }));
    expect(stages[0].widthPct).toBe(25);
    expect(stages[1].widthPct).toBe(100);
  });

  it("degrades an unavailable table to null rather than zero", () => {
    // getOverview() guards each metric independently; null means "could not read",
    // which must not be rendered as a real 0 or drag a conversion to 0%.
    const stages = buildFunnel(
      counts({ leads: 10, docs: null, declaration: 3 }),
    );
    const by = Object.fromEntries(stages.map((s) => [s.key, s]));
    expect(by.docs.count).toBeNull();
    expect(by.docs.conversion).toBeNull();
    expect(by.docs.widthPct).toBe(0);
    // An unknown predecessor makes the next conversion unknown too.
    expect(by.declaration.conversion).toBeNull();
  });

  it("survives every stage being unavailable", () => {
    const stages = buildFunnel({
      leads: null,
      docs: null,
      declaration: null,
      filed: null,
      paid: null,
    });
    expect(stages).toHaveLength(5);
    for (const s of stages) {
      expect(s.count).toBeNull();
      expect(s.conversion).toBeNull();
      expect(s.widthPct).toBe(0);
    }
  });
});

describe("FILED_LEAD_STATUSES", () => {
  it("only contains real pipeline stages", () => {
    for (const s of FILED_LEAD_STATUSES) {
      expect(isLeadStatus(s)).toBe(true);
    }
  });

  it("counts refund_received as filed", () => {
    // A refund cannot arrive for a return that was never filed, so excluding it
    // would make the funnel shrink as leads progress past filing.
    expect([...FILED_LEAD_STATUSES]).toEqual(["filed", "refund_received"]);
  });
});

describe("isBeforeDocsReceived", () => {
  it("is true only for the stages ahead of docs_received", () => {
    expect(isBeforeDocsReceived("new")).toBe(true);
    expect(isBeforeDocsReceived("contacted")).toBe(true);
    expect(isBeforeDocsReceived("docs_requested")).toBe(true);
  });

  it("is false from docs_received onwards", () => {
    for (const s of [
      "docs_received",
      "ready_to_file",
      "filed",
      "refund_received",
    ]) {
      expect(isBeforeDocsReceived(s)).toBe(false);
    }
  });

  it("excludes `dead` despite its trailing position in LEAD_STATUSES", () => {
    // The regression this guards: `dead` is authored LAST (index 7, after
    // refund_received) because the array is pipeline-first with the side-exit at the
    // end. A bare index comparison would therefore call a dead lead "progressed" —
    // and, inverted, would call it early-stage drift worth chasing. It is neither.
    expect(LEAD_STATUSES.indexOf("dead")).toBeGreaterThan(
      LEAD_STATUSES.indexOf("refund_received"),
    );
    expect(isBeforeDocsReceived("dead")).toBe(false);
  });

  it("does not interpret values outside the vocabulary", () => {
    for (const v of ["", "nope", "New", null, undefined, 0, {}]) {
      expect(isBeforeDocsReceived(v)).toBe(false);
    }
  });
});
