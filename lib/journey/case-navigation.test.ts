import { describe, expect, it } from "vitest";
import { caseStationHref, resumeStation } from "./case-navigation";

describe("shared case navigation", () => {
  it.each(["documents", "ai_review", "questions", "form"] as const)(
    "maps %s to the same station through either proof",
    (station) => {
      const session = caseStationHref(
        { kind: "session", leadId: "case 1" },
        station,
      );
      const token = caseStationHref(
        { kind: "token", token: "private token" },
        station,
      );
      expect(session).toContain("case=case%201");
      expect(token).toContain("/upload/private%20token/");
      expect(session).not.toContain("token");
      if (station === "ai_review") {
        expect(session).toContain("#ai-review");
        expect(token).toContain("#ai-review");
      }
    },
  );
  it("composes revision selectors with account case selectors", () => {
    expect(
      caseStationHref(
        { kind: "session", leadId: "mine" },
        "form",
        "revision 2",
      ),
    ).toBe("/dashboard/return?case=mine&revision=revision%202");
    expect(
      caseStationHref({ kind: "token", token: "tok" }, "form", "revision 2"),
    ).toBe("/upload/tok/return?revision=revision%202");
  });
  it("does not resume answered cases past unfinished processing", () => {
    const artifacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      proposalCount: 1,
      answerCount: 1,
      declarationCount: 0,
      aiReviewComplete: true,
    };
    expect(resumeStation(artifacts, "awaiting_processing")).toBe("ai_review");
    expect(resumeStation(artifacts, "ready")).toBe("form");
  });
});
