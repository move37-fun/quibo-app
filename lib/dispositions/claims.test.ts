import { describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import type { Answer } from "@/lib/live-questions/types";
import { claimsFromResolvedLines } from "./claims";
import { resolveGroupLines } from "./resolve";
import { disposition, group, proposalFor, THREE } from "./test-fixtures";

// 4820 + 1200 + 31000 = 37020
const ACCEPTED: Answer = {
  questionId: "confirm_batch:screwfix",
  kind: "confirm_batch",
  accepted: true,
  category: "materials",
};

const resolved = (
  g: ReturnType<typeof group>,
  map: Map<string, ReturnType<typeof disposition>>,
) => resolveGroupLines(g, proposalFor(g), map);

/** Every line decided as materials at 100%, which is what a bulk "yes, all of it" writes. */
const allMaterials = (g: ReturnType<typeof group>) =>
  new Map(
    dispositionKeys(g.lines).map((k) => [
      k,
      disposition({ lineKey: k, category: "materials", decidedBy: "bulk" }),
    ]),
  );

describe("claimsFromResolvedLines", () => {
  it("retains only the selected payment identities for an AI-excluded merchant", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const proposal = asProposal({
      group: g,
      outcome: {
        kind: "personal",
        confidence: "high",
        reason: "Personal spending",
      },
    });
    const selected = new Map([
      [
        keys[1],
        disposition({
          lineKey: keys[1],
          category: "materials",
          decidedBy: "line",
        }),
      ],
    ]);
    const claims = claimsFromResolvedLines(
      g,
      proposal,
      ACCEPTED,
      resolveGroupLines(g, proposal, selected),
    );
    expect(claims).toHaveLength(1);
    expect(claims[0].sourceLineKeys).toEqual([keys[1]]);
  });
  it("produces ONE claim for a group whose lines all agree", () => {
    const g = group(THREE);
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, allMaterials(g)),
    );
    expect(claims).toHaveLength(1);
    expect(claims[0].category).toBe("materials");
    expect(claims[0].claimablePence).toBe(37020);
  });

  it("produces NO claim from a line with no disposition, since undecided never reaches a return", () => {
    const g = group(THREE);
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, new Map()),
    );
    expect(claims).toHaveLength(0);
  });

  it("splits a group into one claim per (category, work share) cluster", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(keys[2], disposition({ lineKey: keys[2], category: "other" }));
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, map),
    );
    expect(claims).toHaveLength(2);
    expect(claims.map((c) => c.category).sort()).toEqual([
      "materials",
      "other",
    ]);
  });

  it("sums each cluster from ITS OWN lines, never from group.totalPence", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(keys[2], disposition({ lineKey: keys[2], category: "other" }));
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, map),
    );
    const materials = claims.find((c) => c.category === "materials");
    const other = claims.find((c) => c.category === "other");
    expect(materials?.claimablePence).toBe(6020); // 4820 + 1200, NOT 37020
    expect(other?.claimablePence).toBe(31000);
    expect(
      (materials?.claimablePence ?? 0) + (other?.claimablePence ?? 0),
    ).toBe(g.totalPence);
  });

  it("omits a NULL-category cluster from the claims entirely", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(keys[2], disposition({ lineKey: keys[2], category: null }));
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, map),
    );
    expect(claims).toHaveLength(1);
    expect(claims[0].claimablePence).toBe(6020);
  });

  it("reduces a partial-work cluster with the same arithmetic the card shows", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        category: "materials",
        workUsePercent: 50,
      }),
    );
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, map),
    );
    // Two clusters: materials@100 (6020) and materials@50 (31000 -> 15500).
    expect(claims).toHaveLength(2);
    expect(claims.map((c) => c.claimablePence).sort((a, b) => a - b)).toEqual([
      6020, 15500,
    ]);
  });

  it("gives a reduced cluster a non-null basis, since a reduced claim must explain itself", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        category: "materials",
        workUsePercent: 50,
      }),
    );
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, map),
    );
    const reduced = claims.find((c) => c.claimablePence === 15500);
    expect(reduced?.basis).not.toBeNull();
    expect(reduced?.basis?.grossPence).toBe(31000); // the CLUSTER's gross, not the group's
    expect(reduced?.basis?.privateUsePercent).toBe(50);
  });

  // Fix round 2: EVERY apportionment assertion above uses 50% work use, and a
  // 50/50 split is invariant under inversion — an implementation that claims
  // the PRIVATE share instead of the work share would pass every test above
  // unchanged. This test uses an asymmetric split so an inverted
  // implementation cannot hide behind it: 31000 at 20% work use must claim
  // 6200 (31000 * 0.2), never 24800 (31000 * 0.8, what an inverted read would
  // produce and what would still look like a plausible figure on screen).
  it("claims the WORK share, not the private share, on an asymmetric split", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        category: "materials",
        workUsePercent: 20,
      }),
    );
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, map),
    );
    expect(claims).toHaveLength(2);
    const reduced = claims.find((c) => c.claimablePence !== 6020);
    expect(reduced?.claimablePence).toBe(6200);
    expect(reduced?.basis?.privateUsePercent).toBe(80);
  });

  // `evidence` traps: added in fix round 1 after a review caught the wrong
  // precedent (matching on "a bank line exists" rather than on "whose
  // judgement the classification rests on" — see lib/live-questions/apply.ts:318).
  it("gives a cluster that KEPT the proposal's category evidence 'document'", () => {
    const g = group(THREE);
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, allMaterials(g)),
    );
    expect(claims[0].evidence).toBe("document");
  });

  it("gives a cluster whose category CONTRADICTS the proposal evidence 'customer_assertion'", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(keys[2], disposition({ lineKey: keys[2], category: "other" }));
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, map),
    );
    const other = claims.find((c) => c.category === "other");
    const materials = claims.find((c) => c.category === "materials");
    expect(other?.evidence).toBe("customer_assertion");
    expect(materials?.evidence).toBe("document");
  });

  it("does NOT flip evidence to 'customer_assertion' on apportionment alone", () => {
    const g = group(THREE);
    const keys = dispositionKeys(g.lines);
    const map = allMaterials(g);
    map.set(
      keys[2],
      disposition({
        lineKey: keys[2],
        category: "materials",
        workUsePercent: 50,
      }),
    );
    const claims = claimsFromResolvedLines(
      g,
      proposalFor(g),
      ACCEPTED,
      resolved(g, map),
    );
    const reduced = claims.find((c) => c.claimablePence === 15500);
    // Same category as the proposal (materials), only the work share differs.
    expect(reduced?.evidence).toBe("document");
  });

  // Fix round 2: the `proposedCategory === null -> "customer_assertion"` path
  // (a category the customer named for a merchant we never proposed a
  // category for at all) had no test. Mirrors the "resolves an UNPLACEABLE
  // proposal to null and undecided, not to excluded" fixture in
  // resolve.test.ts.
  it("gives a cluster built from a NEVER-PROPOSED outcome evidence 'customer_assertion'", () => {
    const g = group(THREE);
    const unplaceable = asProposal({
      group: g,
      outcome: { kind: "unplaceable", reason: "We can't tell what this is." },
    });
    // The customer named "materials" for every line via a place_unknown /
    // cash_withdrawal answer upstream, represented here as ordinary
    // dispositions — resolveGroupLines does not care which answer kind wrote
    // them, only that a row exists.
    const claims = claimsFromResolvedLines(
      g,
      unplaceable,
      ACCEPTED,
      resolveGroupLines(g, unplaceable, allMaterials(g)),
    );
    expect(claims).toHaveLength(1);
    expect(claims[0].category).toBe("materials");
    expect(claims[0].evidence).toBe("customer_assertion");
  });
});
