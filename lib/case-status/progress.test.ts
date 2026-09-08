import { describe, expect, it } from "vitest";
import {
  CASE_STAGE_COPY,
  CASE_STAGES,
  type CaseArtefacts,
  caseStageFrom,
  nextStepLine,
} from "./progress";

function artefacts(over: Partial<CaseArtefacts> = {}): CaseArtefacts {
  return {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
    ...over,
  };
}

describe("caseStageFrom", () => {
  it("starts at awaiting_documents when nothing has arrived", () => {
    expect(caseStageFrom(artefacts())).toBe("awaiting_documents");
  });

  // THE FAILURE THIS EXISTS TO PREVENT. `leads.status` lags — every quibo-test
  // lead sat at `new` while five had uploaded. Telling someone who has done the
  // work that we have nothing is the worst thing this screen could say.
  it("says documents received on a CIS submission alone", () => {
    expect(caseStageFrom(artefacts({ cisDocumentsReceived: true }))).toBe(
      "documents_received",
    );
  });

  it("says documents received on a statement batch alone", () => {
    expect(caseStageFrom(artefacts({ statementBatchCount: 1 }))).toBe(
      "documents_received",
    );
  });

  it("advances to checking once a statement has been parsed", () => {
    expect(
      caseStageFrom(
        artefacts({ statementBatchCount: 1, parsedStatementCount: 1 }),
      ),
    ).toBe("checking");
  });

  // Parsing is evidence work has begun regardless of how the documents arrived,
  // so it must not depend on the CIS half having been submitted too.
  it("reaches checking even when no CIS document was ever submitted", () => {
    expect(
      caseStageFrom(
        artefacts({ cisDocumentsReceived: false, parsedStatementCount: 2 }),
      ),
    ).toBe("checking");
  });

  // Monotonicity: every input only accumulates, so walking them up must never
  // move the stage backwards. A subbie refreshing the page must not watch their
  // case regress.
  it("never moves backwards as artefacts accumulate", () => {
    const steps: CaseArtefacts[] = [
      artefacts(),
      artefacts({ statementBatchCount: 1 }),
      artefacts({ statementBatchCount: 1, cisDocumentsReceived: true }),
      artefacts({
        statementBatchCount: 2,
        cisDocumentsReceived: true,
        parsedStatementCount: 1,
      }),
    ];
    const indices = steps.map((s) => CASE_STAGES.indexOf(caseStageFrom(s)));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });
});

describe("nextStepLine", () => {
  // The default, and the one that matters: no turnaround has been agreed, so
  // the copy must stand on its own rather than trail off.
  it("states the next step with NO timeframe when none is configured", () => {
    const line = nextStepLine("documents_received", null);
    expect(line).toBe(CASE_STAGE_COPY.documents_received.body);
    expect(line).not.toMatch(/\bdays?\b|\bweeks?\b/);
    expect(line.trim().endsWith(".")).toBe(true);
  });

  it("appends Aaron's wording verbatim once one is set", () => {
    expect(nextStepLine("checking", "within a week")).toContain(
      "come back to you within a week.",
    );
  });

  it("has copy for every stage", () => {
    for (const stage of CASE_STAGES) {
      expect(CASE_STAGE_COPY[stage].title.length).toBeGreaterThan(0);
      // No stage may quote a figure — this surface never shows money.
      expect(CASE_STAGE_COPY[stage].body).not.toMatch(/£/);
    }
  });
});
