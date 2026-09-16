import { describe, expect, it } from "vitest";
import { disposition, group, THREE } from "@/lib/dispositions/test-fixtures";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { planBackfill } from "./backfill-dispositions.mjs";

const SCREWFIX = group(THREE);
const accepted = (category: string, at: string) => ({
  questionId: "confirm_batch:screwfix",
  kind: "confirm_batch",
  accepted: true,
  category,
  answeredAt: at,
});

describe("planBackfill", () => {
  it("writes one disposition per line of each answered group", () => {
    const plan = planBackfill(
      [accepted("materials", "2026-09-01")],
      [SCREWFIX],
      new Map(),
    );
    expect(plan).toHaveLength(3);
    expect(plan.map((p) => p.lineKey).sort()).toEqual(
      [...dispositionKeys(SCREWFIX.lines)].sort(),
    );
  });

  it("stamps decidedBy 'bulk', since a group answer is what it came from", () => {
    const plan = planBackfill(
      [accepted("materials", "2026-09-01")],
      [SCREWFIX],
      new Map(),
    );
    for (const p of plan) expect(p.decidedBy).toBe("bulk");
  });

  it("uses the NEWEST answer per question id, matching listAnswers' latest-wins", () => {
    const plan = planBackfill(
      [accepted("materials", "2026-09-01"), accepted("other", "2026-09-05")],
      [SCREWFIX],
      new Map(),
    );
    for (const p of plan) expect(p.category).toBe("other");
  });

  it("skips a line that already has a disposition, so a re-run is idempotent", () => {
    const keys = dispositionKeys(SCREWFIX.lines);
    const existing = new Map([[keys[0], disposition({ lineKey: keys[0] })]]);
    const plan = planBackfill(
      [accepted("materials", "2026-09-01")],
      [SCREWFIX],
      existing,
    );
    expect(plan).toHaveLength(2);
    expect(plan.some((p) => p.lineKey === keys[0])).toBe(false);
  });

  it("plans nothing for a case-level answer, which has no group to fan out over", () => {
    const plan = planBackfill(
      [
        {
          questionId: "turnover_declared",
          kind: "turnover_declared",
          pence: 1,
        },
      ],
      [SCREWFIX],
      new Map(),
    );
    expect(plan).toHaveLength(0);
  });

  it("INVERTS an apportionment's privateUsePercent into a work share", () => {
    const plan = planBackfill(
      [
        accepted("phone_and_internet", "2026-09-01"),
        {
          questionId: "apportionment:screwfix",
          kind: "apportionment",
          privateUsePercent: 30,
        },
      ],
      [SCREWFIX],
      new Map(),
    );
    // 30% private is 70% work. Copying it across unchanged under-claims by 40
    // points with every individual figure still real. Same trap as Task 6.
    for (const p of plan) expect(p.workUsePercent).toBe(70);
  });
});
