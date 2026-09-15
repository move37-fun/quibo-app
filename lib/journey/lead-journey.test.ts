import { describe, expect, it } from "vitest";
import { leadJourneyFrom } from "@/lib/journey/lead-journey";
import type { JourneyArtifacts, JourneyStation } from "@/lib/journey/stations";

const artifacts = (over: Partial<JourneyArtifacts> = {}): JourneyArtifacts => ({
  cisDocumentsReceived: false,
  cisSkipped: false,
  statementBatchCount: 0,
  proposalCount: 0,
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

  // `unreadable` means the counts exist and we could not see them. Every
  // station reports `unknown`: not `not_reached` (that would tell staff a
  // subbie sent nothing last week when we simply cannot tell) and not
  // `reached` even where a visit exists (a visit alone cannot distinguish
  // "opened and sent" from "opened and sent nothing", so asserting it would
  // be the same false claim in a smaller font).
  it("reports unknown for every station when the counts are unreadable, even a visited one", () => {
    const rows = leadJourneyFrom({ kind: "unreadable" }, visited("questions"));

    expect(progressOf(rows, "estimate")).toBe("unknown");
    expect(progressOf(rows, "questions")).toBe("unknown");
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
