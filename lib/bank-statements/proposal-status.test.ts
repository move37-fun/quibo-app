import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { proposalsAttempted, summarizeProposals } from "./proposal-status";
import type { ProposalRecord } from "./proposal-store";

function group(merchantKey: string, totalPence = 10_000): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: merchantKey.toUpperCase(),
    lines: [
      {
        date: "2025-06-02",
        description: merchantKey.toUpperCase(),
        moneyOutPence: totalPence,
      },
    ],
    totalPence,
  };
}

function row(
  merchantKey: string,
  overrides: Partial<ProposalRecord> = {},
): ProposalRecord {
  return {
    batchId: "b1",
    leadId: "l1",
    taxYear: "2025/26",
    merchantKey,
    outcome: "proposed",
    category: "tools_and_equipment",
    // Null = the model proposed it, which is every row this suite is about. An
    // override sets it to an admin's email; latest-row-wins does the rest.
    proposedBy: null,
    confidence: "high",
    reason: "Trade tool merchant.",
    matched: null,
    model: "claude-opus-5",
    usage: null,
    proposedAt: "2026-08-11T09:00:00.000Z",
    ...overrides,
  };
}

describe("summarizeProposals", () => {
  it("rebuilds a branded Proposal from a stored row, joined to its live group", () => {
    // The group (and its AMOUNTS) come from the live parse, never from this
    // table — the table stores no amount at all.
    const summary = summarizeProposals(
      [group("screwfix", 4_599)],
      [row("screwfix")],
    );
    expect(summary.proposals).toHaveLength(1);
    expect(summary.proposals[0].group.totalPence).toBe(4_599);
    expect(summary.proposals[0].outcome).toEqual({
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
    });
  });

  it("keeps the LATEST row per merchant when a re-run appended a second", () => {
    // Rows passed newest-first in the ARRAY, oldest-first by `proposedAt` — the
    // reverse of getProposalsForBatch's ORDER BY. This makes the assertion
    // depend on summarizeProposals sorting by `proposedAt` itself rather than on
    // array order: without the defensive sort, the LAST array element
    // ("materials", the older row) would win instead of the newer one.
    const summary = summarizeProposals(
      [group("screwfix")],
      [
        row("screwfix", {
          category: "tools_and_equipment",
          proposedAt: "2026-08-11T10:00:00.000Z",
        }),
        row("screwfix", {
          category: "materials",
          proposedAt: "2026-08-11T09:00:00.000Z",
        }),
      ],
    );
    expect(summary.proposals).toHaveLength(1);
    const outcome = summary.proposals[0].outcome;
    expect(outcome.kind === "proposed" && outcome.category).toBe(
      "tools_and_equipment",
    );
  });

  it("reports a merchant with NO row as missing rather than dropping it", () => {
    // A dropped merchant is spend that is neither proposed nor excluded — it
    // silently vanishes from the tax year, which is the invisible under-claim
    // this whole summariser exists to prevent.
    const summary = summarizeProposals(
      [group("screwfix"), group("vodafone")],
      [row("screwfix")],
    );
    expect(summary.proposals).toHaveLength(1);
    expect(summary.missingMerchantKeys).toEqual(["vodafone"]);
  });

  it("ignores a stored row whose merchant is no longer in the batch", () => {
    // A re-parse can change how narratives normalise, orphaning an old row. The
    // live groups are authoritative; an orphan must not invent a group.
    const summary = summarizeProposals(
      [group("screwfix")],
      [row("screwfix"), row("merchant that no longer normalises this way")],
    );
    expect(summary.proposals).toHaveLength(1);
    expect(summary.missingMerchantKeys).toEqual([]);
  });

  it("rebuilds unplaceable and never_allowable, not just proposed", () => {
    const summary = summarizeProposals(
      [group("mystery"), group("parking fine council")],
      [
        row("mystery", {
          outcome: "unplaceable",
          category: null,
          confidence: null,
          reason: "Could not tell what this is.",
        }),
        row("parking fine council", {
          outcome: "never_allowable",
          category: null,
          confidence: null,
          reason: null,
          matched: "parking fine",
        }),
      ],
    );
    const kinds = summary.proposals.map((p) => p.outcome.kind).sort();
    expect(kinds).toEqual(["never_allowable", "unplaceable"]);
    // A regression that rebuilds both outcomes but ALSO reports either merchant
    // as missing would still pass the assertion above; this catches that.
    expect(summary.missingMerchantKeys).toEqual([]);
  });

  it("drops a row whose stored fields cannot form a valid outcome", () => {
    // Fail closed rather than minting a Proposal with a null category: a
    // `proposed` outcome without a category would reach buildQuestions and ask
    // the customer to confirm nothing.
    const summary = summarizeProposals(
      [group("screwfix")],
      [row("screwfix", { category: null })],
    );
    expect(summary.proposals).toEqual([]);
    expect(summary.missingMerchantKeys).toEqual(["screwfix"]);
  });

  it("drops a row whose category id is stale (no longer in the taxonomy)", () => {
    // "capital_item" was a real outcome kind before Aaron chose the cash basis
    // on 7 Aug 2026, which deleted it from ExpenseCategoryId entirely — see
    // config/expense-categories.ts. A row written by that earlier build still
    // carries the string in the database (no CHECK constraint), so this must
    // fail closed rather than mint a Proposal with an id nothing recognises.
    const summary = summarizeProposals(
      [group("wickes")],
      [
        row("wickes", {
          category: "capital_item" as ProposalRecord["category"],
        }),
      ],
    );
    expect(summary.proposals).toEqual([]);
    expect(summary.missingMerchantKeys).toEqual(["wickes"]);
  });

  it("drops a row whose confidence band this build does not recognise", () => {
    // The `category` guard above had a test from the day it was written and this
    // one did not, so deleting the CONFIDENCE_BANDS line left the suite green —
    // the definition of an unasserted guard. Same reasoning as its sibling: the
    // column carries no CHECK constraint and the type is an unchecked cast, so a
    // band written by another build (or by hand) reaches here as a plain string.
    //
    // Degrading safely is WHY this was carried rather than fixed before merge, and
    // is not a reason to leave it untested: an unrecognised band would otherwise
    // flow into `confidence === "high" ? confirm_batch : confirm_group`, which
    // sends it down the more cautious individually-asked path. Dropping the row
    // instead is more cautious still — the merchant surfaces in
    // missingMerchantKeys rather than being asked about under a confidence nobody
    // can interpret.
    const summary = summarizeProposals(
      [group("wickes")],
      [
        row("wickes", {
          confidence: "very-high" as ProposalRecord["confidence"],
        }),
      ],
    );
    expect(summary.proposals).toEqual([]);
    expect(summary.missingMerchantKeys).toEqual(["wickes"]);
    expect(summary.attempted).toBe(true);
  });

  it("drops a row whose outcome string this build does not recognise", () => {
    // No CHECK constraint on the column, on purpose. A row written by a build that
    // still had `capital_item` must fail closed, not become a claim.
    const summary = summarizeProposals(
      [group("wickes")],
      [row("wickes", { outcome: "capital_item" as ProposalRecord["outcome"] })],
    );
    expect(summary.proposals).toEqual([]);
    expect(summary.missingMerchantKeys).toEqual(["wickes"]);
    expect(summary.attempted).toBe(true);
  });

  it("distinguishes 'never attempted' from 'attempted, all missing'", () => {
    // The route's re-send guard needs this: no rows at all is a first run, but
    // rows that all failed to rebuild must not read as a fresh batch.
    expect(summarizeProposals([group("a")], []).attempted).toBe(false);
    expect(
      summarizeProposals([group("a")], [row("a", { category: null })])
        .attempted,
    ).toBe(true);
  });

  it("rebuilds a stored personal row", () => {
    const summary = summarizeProposals(
      [group("netflix com dd")],
      [
        row("netflix com dd", {
          outcome: "personal",
          category: null,
          confidence: "medium",
          reason: "Streaming entertainment subscription.",
        }),
      ],
    );

    expect(summary.missingMerchantKeys).toEqual([]);
    expect(summary.proposals[0].outcome).toEqual({
      kind: "personal",
      confidence: "medium",
      reason: "Streaming entertainment subscription.",
    });
  });

  it("keeps a stored clothing reason and treats legacy reasons as other personal spending", () => {
    const current = summarizeProposals(
      [group("clothes")],
      [
        row("clothes", {
          outcome: "personal",
          category: null,
          confidence: "high",
          reason: "Ordinary clothing shop.",
          personalReason: "ordinary_clothing",
        }),
      ],
    );
    expect(current.proposals[0].outcome).toMatchObject({
      kind: "personal",
      personalReason: "ordinary_clothing",
    });
    const legacy = summarizeProposals(
      [group("clothes")],
      [
        row("clothes", {
          outcome: "personal",
          category: null,
          confidence: "high",
          reason: "Clothes.",
          personalReason: null,
        }),
      ],
    );
    expect(legacy.proposals[0].outcome).not.toHaveProperty("personalReason");
  });

  // Symmetric with the `proposed` branch: a row that cannot form a valid outcome
  // is DROPPED into missingMerchantKeys, never coerced. A personal row with no
  // reason would otherwise put an unexplained merchant on the exclusion screen.
  it("drops a personal row with no reason", () => {
    const summary = summarizeProposals(
      [group("netflix com dd")],
      [
        row("netflix com dd", {
          outcome: "personal",
          category: null,
          reason: null,
        }),
      ],
    );

    expect(summary.proposals).toEqual([]);
    expect(summary.missingMerchantKeys).toEqual(["netflix com dd"]);
  });

  it("drops a personal row whose confidence is not a known band", () => {
    const summary = summarizeProposals(
      [group("netflix com dd")],
      [
        row("netflix com dd", {
          outcome: "personal",
          category: null,
          confidence: "certain" as never,
          reason: "Streaming entertainment subscription.",
        }),
      ],
    );

    expect(summary.proposals).toEqual([]);
    expect(summary.missingMerchantKeys).toEqual(["netflix com dd"]);
  });
});

describe("proposalsAttempted", () => {
  // The runner (pipeline-runner.ts) calls this directly rather than
  // summarizeProposals, so it must not need a batch's MerchantGroup[] at all.
  it("is exactly 'does any row exist for this batch', with no groups needed", () => {
    expect(proposalsAttempted([])).toBe(false);
    expect(proposalsAttempted([row("a")])).toBe(true);
  });

  it("agrees with summarizeProposals().attempted on the same rows", () => {
    // One definition read two ways: this pins that the runner's shortcut and the
    // full summary can never disagree about whether a batch was attempted.
    const rows = [row("a", { category: null })];
    expect(proposalsAttempted(rows)).toBe(
      summarizeProposals([group("a")], rows).attempted,
    );
  });
});

describe("reused proposals", () => {
  it("keeps a partially reused batch eligible for categorisation", () => {
    const rows = [row("screwfix", { reusedFromProposalId: "original" })];
    expect(proposalsAttempted(rows)).toBe(false);
    expect(
      summarizeProposals([group("screwfix"), group("shell")], rows).attempted,
    ).toBe(false);
    expect(
      summarizeProposals([group("screwfix"), group("shell")], rows)
        .missingMerchantKeys,
    ).toEqual(["shell"]);
  });

  it("completes a batch when every live merchant has a valid reused proposal", () => {
    expect(
      summarizeProposals(
        [group("screwfix")],
        [row("screwfix", { reusedFromProposalId: "original" })],
      ).attempted,
    ).toBe(true);
  });

  it("does not mistake an invalid reused proposal for a completed batch", () => {
    expect(
      summarizeProposals(
        [group("screwfix")],
        [row("screwfix", { category: null, reusedFromProposalId: "original" })],
      ).attempted,
    ).toBe(false);
  });
});
