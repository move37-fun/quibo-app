import { describe, expect, it } from "vitest";
import { isAiReviewComplete, type ParseProgress } from "./parse-progress";

const finished = (): ParseProgress => ({
  files: [
    { name: "bank.pdf", family: "bank", state: "read", reason: null },
    { name: "card.pdf", family: "credit_card", state: "read", reason: null },
  ],
  read: 3,
  total: 3,
  spendLines: 2,
  merchants: 2,
  sorting: [
    { key: "not_claimed", label: "Not counting as expenses", payments: 2 },
  ],
  categorised: "done",
  blockedFamilies: [],
  cis: { files: [{ name: "cis.pdf", state: "reconciled" }], receivedAt: null },
});

describe("AI review completion", () => {
  it("allows a finished job even when merchants were left out", () => {
    expect(isAiReviewComplete(finished())).toBe(true);
  });
  it.each(["waiting", "reading", undefined] as const)(
    "blocks incomplete CIS (%s) even after bank/card sorting",
    (state) => {
      const progress = finished();
      if (!progress.cis) throw new Error("Missing CIS fixture");
      progress.cis.files = [{ name: "cis.pdf", state }];
      expect(isAiReviewComplete(progress)).toBe(false);
    },
  );
  it("blocks an active CIS job despite an earlier reconciled result", () => {
    expect(
      isAiReviewComplete({
        ...finished(),
        cis: {
          files: [{ name: "cis.pdf", state: "reconciled" }],
          receivedAt: null,
          processingActive: true,
        },
      }),
    ).toBe(false);
  });
  it("does not require optional card statements that were never uploaded", () => {
    const progress = finished();
    progress.files = progress.files.filter(
      (file) => file.family !== "credit_card",
    );
    expect(isAiReviewComplete(progress)).toBe(true);
  });
  it("blocks unreadable CIS state", () => {
    expect(
      isAiReviewComplete({
        ...finished(),
        cis: { files: [], receivedAt: null, stateReadFailed: true },
      }),
    ).toBe(false);
  });
  it.each([
    "pending",
    "queued",
    "running",
    "paused",
    "unknown",
    "partial",
    "blocked",
  ] as const)("blocks unfinished sorting (%s)", (categorised) => {
    expect(isAiReviewComplete({ ...finished(), categorised })).toBe(false);
  });
  it.each(["bank", "credit_card"] as const)(
    "blocks a new %s file despite earlier completed results",
    (family) => {
      const progress = finished();
      progress.files = [
        ...progress.files,
        { name: "new.pdf", family, state: "waiting", reason: null },
      ];
      expect(isAiReviewComplete(progress)).toBe(false);
    },
  );
  it("does not invent completion without any documents", () => {
    expect(isAiReviewComplete({ ...finished(), files: [], cis: null })).toBe(
      false,
    );
  });
});
