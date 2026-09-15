import { describe, expect, it } from "vitest";
import { leadJourneyFrom } from "@/lib/journey/lead-journey";
import type { JourneyArtifacts, JourneyStation } from "@/lib/journey/stations";

const artifacts = (over: Partial<JourneyArtifacts> = {}): JourneyArtifacts => ({
  cisDocumentsReceived: false,
  statementBatchCount: 0,
  parsedStatementCount: 0,
  answerCount: 0,
  declarationCount: 0,
  ...over,
});

const known = (over: Partial<JourneyArtifacts> = {}) =>
  ({ kind: "known", artifacts: artifacts(over) }) as const;

const visited = (...s: JourneyStation[]) => new Set<JourneyStation>(s);

const progressOf = (
  rows: ReturnType<typeof leadJourneyFrom>,
  s: JourneyStation,
) => rows.find((r) => r.station === s)?.progress;

describe("leadJourneyFrom", () => {
  it("returns all six stations in order", () => {
    const rows = leadJourneyFrom(known(), visited());

    expect(rows.map((r) => r.station)).toEqual([
      "estimate",
      "cis_documents",
      "bank_documents",
      "ai_review",
      "questions",
      "form",
    ]);
  });

  it("marks a station completed when its artefact is present", () => {
    const rows = leadJourneyFrom(
      known({ cisDocumentsReceived: true }),
      visited(),
    );

    expect(progressOf(rows, "cis_documents")).toBe("completed");
  });

  // THE WHOLE POINT: opened the page, sent nothing.
  it("marks a visited station with no artefact as reached, not completed", () => {
    const rows = leadJourneyFrom(known(), visited("cis_documents"));

    expect(progressOf(rows, "cis_documents")).toBe("reached");
  });

  it("prefers completed over reached when both are true", () => {
    const rows = leadJourneyFrom(
      known({ cisDocumentsReceived: true }),
      visited("cis_documents"),
    );

    expect(progressOf(rows, "cis_documents")).toBe("completed");
  });

  it("marks an untouched station not_reached", () => {
    const rows = leadJourneyFrom(known(), visited());

    expect(progressOf(rows, "bank_documents")).toBe("not_reached");
  });

  // A lead row IS the estimate's artefact, so holding counts at all completes it.
  it("completes estimate whenever we hold counts", () => {
    const rows = leadJourneyFrom(known(), visited());

    expect(progressOf(rows, "estimate")).toBe("completed");
  });

  // `unreadable` means the counts exist and we could not see them. Claiming
  // nothing is completed would tell staff a subbie sent nothing last week.
  it("reports no completion when the counts are unreadable, but keeps visits", () => {
    const rows = leadJourneyFrom({ kind: "unreadable" }, visited("questions"));

    expect(progressOf(rows, "estimate")).toBe("not_reached");
    expect(progressOf(rows, "questions")).toBe("reached");
  });

  it("carries the same labels the customer rail uses", () => {
    const rows = leadJourneyFrom(known(), visited());

    expect(rows.map((r) => r.label)).toEqual([
      "Estimate",
      "CIS documents",
      "Bank documents",
      "AI review",
      "Questions",
      "Form",
    ]);
  });
});
