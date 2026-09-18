import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainCall, ChainResult } from "../../test/stubs/supabase-chain";

/**
 * Unit tests for `loadCaseArtefacts`, against a stubbed Supabase builder
 * (test/stubs/supabase-chain.ts). No test file existed for this module before, so the
 * hand-written `.or("submitted_at.not.is.null,statements_received_at.not.is.null")`
 * filter — the whole behavioural change of the two-marker column work, and something
 * `tsc` cannot check — went unexercised. The one property that matters: a lead who has
 * ONLY sent files through the in-calculator step (statements_received_at set,
 * submitted_at still null) must still count as having sent CIS documents.
 */

const h = vi.hoisted(() => ({
  queue: [] as unknown[],
  calls: [] as unknown[],
  clientThrows: false,
}));

vi.mock("@/lib/supabase/server", async () => {
  const { chainClient } = await import("../../test/stubs/supabase-chain");
  return {
    getServiceSupabase: () => {
      if (h.clientThrows) throw new Error("invalid Supabase configuration");
      return chainClient(h.queue as ChainResult[], h.calls as ChainCall[]);
    },
  };
});

import { loadCaseArtefacts } from "./store";

const queue = h.queue as ChainResult[];
const calls = h.calls as ChainCall[];

beforeEach(() => {
  queue.length = 0;
  calls.length = 0;
  h.clientThrows = false;
});

/**
 * Queue the seven counts in the order loadCaseArtefacts reads them: cis, batches,
 * proposals, answers, declarations, skipped, review completion. The last four default to 0 so the
 * pre-existing tests, which only ever cared about the first three, need no
 * changes here.
 */
function queueCounts(
  cisCount: number,
  batchCount: number,
  proposalCount: number,
  answerCount = 0,
  declarationCount = 0,
  skippedCount = 0,
  reviewCompleteCount = 0,
) {
  queue.push({ data: null, error: null, count: cisCount });
  queue.push({ data: null, error: null, count: batchCount });
  queue.push({ data: null, error: null, count: proposalCount });
  queue.push({ data: null, error: null, count: answerCount });
  queue.push({ data: null, error: null, count: declarationCount });
  queue.push({ data: null, error: null, count: skippedCount });
  queue.push({ data: null, error: null, count: reviewCompleteCount });
}

const READ_ORDER = [
  "cis",
  "batches",
  "proposals",
  "answers",
  "declarations",
  "skipped",
  "review_complete",
] as const;

/**
 * Queue all six counts as zero except `which`, which errors instead. Used to
 * prove each of the six reads independently trips the "return null, not
 * zeros" branch — not just the first one in read order.
 */
function queueCountError(which: (typeof READ_ORDER)[number]) {
  for (const name of READ_ORDER) {
    queue.push(
      name === which
        ? { data: null, error: { message: "boom" } }
        : { data: null, error: null, count: 0 },
    );
  }
}

describe("loadCaseArtefacts", () => {
  it("counts a lead who has ONLY a files-only batch (statements_received_at set, submitted_at null) as having received CIS documents", async () => {
    // The stub does not evaluate the filter clause itself — it returns whatever count
    // is queued — so this row represents exactly that lead: `cis_documents` reports a
    // match (count 1) even though `submitted_at` alone would have been null for it.
    queueCounts(1, 0, 0);
    const result = await loadCaseArtefacts("lead-1");
    expect(result).toEqual({
      cisDocumentsReceived: true,
      statementBatchCount: 0,
      proposalCount: 0,
      answerCount: 0,
      declarationCount: 0,
      cisSkipped: false,
      statementReviewCompleted: false,
    });
  });

  it("issues the CIS count against BOTH arrival markers, not just submitted_at", async () => {
    queueCounts(0, 0, 0);
    await loadCaseArtefacts("lead-1");
    const cisCall = calls[0];
    expect(cisCall.table).toBe("cis_documents");
    const orCall = cisCall.methods.find((m) => m.name === "or");
    expect(orCall?.args[0]).toBe(
      "submitted_at.not.is.null,statements_received_at.not.is.null",
    );
  });

  it("reports zero counts as false/0, not null, when every read succeeds", async () => {
    queueCounts(0, 0, 0);
    const result = await loadCaseArtefacts("lead-1");
    expect(result).toEqual({
      cisDocumentsReceived: false,
      statementBatchCount: 0,
      proposalCount: 0,
      answerCount: 0,
      declarationCount: 0,
      cisSkipped: false,
      statementReviewCompleted: false,
    });
  });

  // THE DEFECT THIS TASK FIXES. `parsed_statements` writes a row for a FAILED
  // parse too, so twelve failed card statements used to report `proposalCount`
  // (then `parsedStatementCount`) as 12, advancing `ai_review` past the point
  // where categorisation had produced anything to ask about. The third queued
  // count is now read from `categorize_proposals`, which only gains a row once
  // categorisation actually ran — so a lead with parse failures and nothing
  // categorised must report 0 here, not the failed-parse row count.
  it("reports proposalCount 0 for a lead with failed parses and no proposals", async () => {
    queueCounts(1, 1, 0);
    const result = await loadCaseArtefacts("lead-1");
    expect(result?.proposalCount).toBe(0);
    expect(calls[2].table).toBe("categorize_proposals");
  });

  it("returns null (never zeroed) when a read fails", async () => {
    queue.push({ data: null, error: { message: "boom" } });
    queue.push({ data: null, error: null, count: 0 });
    queue.push({ data: null, error: null, count: 0 });
    const result = await loadCaseArtefacts("lead-1");
    expect(result).toBe(null);
  });

  it("returns null when Supabase rejects a count request", async () => {
    queue.push({ data: null, error: null, throws: true });
    queueCounts(0, 0, 0, 0, 0, 0);

    await expect(loadCaseArtefacts("lead-1")).resolves.toBe(null);
  });

  it("returns null when constructing the Supabase client throws", async () => {
    h.clientThrows = true;

    await expect(loadCaseArtefacts("lead-1")).resolves.toBe(null);
  });

  it("counts answers and declarations alongside the documents", async () => {
    queueCounts(0, 0, 0, 4, 1);

    const artifacts = await loadCaseArtefacts("lead-1");

    expect(artifacts?.answerCount).toBe(4);
    expect(artifacts?.declarationCount).toBe(1);

    // ⚠️ PIN WHICH TABLE EACH READ HIT, not just the values. The stub answers
    // in queue order regardless of table, so transposing the last two
    // `counted(...)` calls in the module would swap these two counts and pass
    // every value assertion above: a subbie with four answers and no
    // declaration would report `declarationCount: 4`, which lights the Form
    // station as done and captions the rail "your return is ready to print".
    expect(calls[3].table).toBe("live_question_answers");
    expect(calls[4].table).toBe("return_declarations");
  });

  it("returns null when the answers count fails", async () => {
    // NULL RATHER THAN ZEROS on any failure. A zeroed set renders as "we're
    // waiting for your documents" at someone who uploaded last week, and the
    // two new queries must fail the same way the original three do.
    queueCountError("answers");

    expect(await loadCaseArtefacts("lead-1")).toBe(null);
  });

  // The fifth read, exercised for the same reason and separately: a declaration
  // count silently zeroed by a failed read is what decides whether the Form
  // station reads as done.
  it("returns null when the declarations count fails", async () => {
    queueCountError("declarations");

    expect(await loadCaseArtefacts("lead-1")).toBe(null);
  });

  // Task 3: a sixth count reads `cis_documents` again, filtered on
  // `cis_skipped_at is not null`, rather than calling
  // `CisDocumentStore.cisSkippedAt` (which would open a second client outside
  // this batch's one parallel round trip).
  it("reports cisSkipped true when a row carries a cis_skipped_at stamp", async () => {
    queueCounts(0, 0, 0, 0, 0, 1);

    const result = await loadCaseArtefacts("lead-1");

    expect(result?.cisSkipped).toBe(true);
    expect(calls[5].table).toBe("cis_documents");
    const notCall = calls[5].methods.find((m) => m.name === "not");
    expect(notCall?.args).toEqual(["cis_skipped_at", "is", null]);
  });

  it("reports cisSkipped false when no row carries a cis_skipped_at stamp", async () => {
    queueCounts(0, 0, 0, 0, 0, 0);

    const result = await loadCaseArtefacts("lead-1");

    expect(result?.cisSkipped).toBe(false);
  });

  it("reports a completed statement review with no proposal rows", async () => {
    queueCounts(0, 1, 0, 0, 0, 0, 1);

    const result = await loadCaseArtefacts("lead-1");

    expect(result?.statementReviewCompleted).toBe(true);
    expect(calls[6].table).toBe("statement_review_completions");
  });

  // NULL RATHER THAN ZEROS on this read too: a defaulted-true skip would
  // assert a decision we could not actually see, matching the same posture
  // the other five reads already take.
  it("returns null when the skipped count fails", async () => {
    queueCountError("skipped");

    expect(await loadCaseArtefacts("lead-1")).toBe(null);
  });
});
