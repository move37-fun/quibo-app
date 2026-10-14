import { describe, expect, it } from "vitest";
import { documentRequirements } from "./document-requirements";
import type { ParseProgress } from "./parse-progress";

const complete = (): ParseProgress => ({
  files: [{ name: "bank.pdf", family: "bank", state: "read", reason: null }],
  cis: { files: [{ name: "cis.pdf", state: "reconciled" }], receivedAt: null },
  read: 2,
  total: 2,
  spendLines: 0,
  merchants: 0,
  sorting: [],
  categorised: "done",
  blockedFamilies: [],
  reviewComplete: true,
});

describe("documentRequirements", () => {
  it("lists both missing required families without requiring credit cards", () => {
    const issues = documentRequirements({
      ...complete(),
      files: [],
      cis: null,
      reviewComplete: false,
    });
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatch(/bank statement/i);
    expect(issues[1]).toMatch(/CIS statement/i);
    expect(issues.join(" ")).not.toMatch(/credit card/i);
  });

  it("reports every failed or unfinished uploaded file, including optional card uploads", () => {
    const issues = documentRequirements({
      ...complete(),
      reviewComplete: false,
      files: [
        { name: "bank.pdf", family: "bank", state: "waiting", reason: null },
        {
          name: "card.pdf",
          family: "credit_card",
          state: "unreadable",
          reason: null,
        },
        { name: "lost.pdf", family: "bank", state: "missing", reason: null },
      ],
      cis: { files: [{ name: "cis.pdf", state: "failed" }], receivedAt: null },
      categorised: "running",
    });
    for (const name of ["bank.pdf", "card.pdf", "lost.pdf", "cis.pdf"]) {
      expect(issues.some((issue) => issue.includes(name))).toBe(true);
    }
    expect(issues.some((issue) => /sorting/i.test(issue))).toBe(true);
  });

  it("reports unavailable CIS status without claiming the statements are missing", () => {
    const issues = documentRequirements({
      ...complete(),
      reviewComplete: false,
      cis: { files: [], receivedAt: null, stateReadFailed: true },
    });
    expect(issues.join(" ")).toMatch(/couldn.t check.*CIS/i);
    expect(issues.join(" ")).not.toMatch(/upload.*CIS/i);
  });

  it("explains unchained statements and paused or unknown sorting", () => {
    for (const categorizeState of ["unchained", "paused", "unknown"] as const) {
      const issues = documentRequirements({
        ...complete(),
        categorised: categorizeState,
        reviewComplete: false,
      });
      expect(issues).toHaveLength(1);
      expect(issues[0]).not.toMatch(/upload/i);
    }
  });

  it("lists account-specific chain gaps while another account is still sorting", () => {
    const ready = complete();
    const issues = documentRequirements({
      ...ready,
      categorised: "running",
      reviewComplete: false,
      uploads: [
        {
          files: ready.files,
          receivedAt: null,
          accountLabel: "Bank account 2",
          sortingState: "unchained",
        },
      ],
    });
    expect(
      issues.some((issue) => /Bank account 2.*do not join up/i.test(issue)),
    ).toBe(true);
    expect(issues.some((issue) => /sorting.*finish/i.test(issue))).toBe(true);
  });

  it("does not blame the PDF for an AI or server failure", () => {
    for (const reason of ["ai_response", "generic"] as const) {
      const ready = complete();
      const issues = documentRequirements({
        ...ready,
        reviewComplete: false,
        files: [{ ...ready.files[0], state: "unreadable", reason }],
      });
      expect(issues.join(" ")).not.toMatch(/readable PDF|send.*again/i);
      expect(issues.join(" ")).toMatch(/bank.pdf.*warning below/i);
    }
  });

  it("does not promise automatic resume for a pause needing a processing check", () => {
    const ready = complete();
    const issues = documentRequirements({
      ...ready,
      reviewComplete: false,
      categorised: "paused",
      files: [{ ...ready.files[0], state: "waiting", processingPaused: true }],
      processingPauses: [{ retryAt: null }],
    });
    expect(issues.join(" ")).not.toMatch(/automatically/i);
    expect(issues.join(" ")).toMatch(/processing check/i);
  });

  it("does not blame held files, but explains a pending final check", () => {
    const ready = complete();
    ready.files = [{ ...ready.files[0], state: "held" }];
    expect(documentRequirements(ready)).toEqual([]);
    expect(
      documentRequirements({ ...ready, reviewComplete: false }).join(" "),
    ).toMatch(/review.*finish/i);
  });
});
