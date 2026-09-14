import { describe, expect, it } from "vitest";
import {
  furthestPosition,
  JOURNEY_STATION_COPY,
  JOURNEY_STATIONS,
  type JourneyArtifacts,
  type JourneyKnowledge,
  journeyCaption,
  journeyStationsFrom,
  positionFromArtifacts,
  positionFromStep,
} from "./stations";

function artifacts(over: Partial<JourneyArtifacts> = {}): JourneyArtifacts {
  return {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
    answerCount: 0,
    declarationCount: 0,
    ...over,
  };
}

const known = (over: Partial<JourneyArtifacts> = {}): JourneyKnowledge => ({
  kind: "known",
  artifacts: artifacts(over),
});

const OPEN = { formReachable: true };

function stateOf(
  rail: ReturnType<typeof journeyStationsFrom>,
  station: string,
) {
  return rail?.find((s) => s.station === station)?.state;
}

describe("journeyStationsFrom", () => {
  it("renders nothing when the counts could not be read", () => {
    expect(journeyStationsFrom({ kind: "unreadable" }, "estimate", OPEN)).toBe(
      null,
    );
  });

  it("renders nothing when there is no position to show", () => {
    expect(journeyStationsFrom(known(), null, OPEN)).toBe(null);
  });

  // Pre-capture there is genuinely nothing to know, which is NOT the same as a
  // failed read. The rail must still draw, honestly, from position alone.
  it("draws from position alone before a lead exists", () => {
    const rail = journeyStationsFrom({ kind: "no_lead" }, "estimate", OPEN);
    expect(stateOf(rail, "estimate")).toBe("current");
    expect(stateOf(rail, "cis_documents")).toBe("upcoming");
  });

  it("marks the estimate done once a lead exists", () => {
    const rail = journeyStationsFrom(known(), "cis_documents", OPEN);
    expect(stateOf(rail, "estimate")).toBe("done");
  });

  // THE FAILURE THIS EXISTS TO PREVENT. Both document steps are skippable, and
  // marking everything left of the position "done" would tell a subbie who
  // skipped CIS that they had sent CIS statements.
  it("marks a skipped station passed_without_sending, never done", () => {
    const rail = journeyStationsFrom(
      known({ statementBatchCount: 1 }),
      "ai_review",
      OPEN,
    );
    expect(stateOf(rail, "cis_documents")).toBe("passed_without_sending");
    expect(stateOf(rail, "bank_documents")).toBe("done");
  });

  it("omits the form station entirely when it cannot be reached", () => {
    const rail = journeyStationsFrom(known(), "questions", {
      formReachable: false,
    });
    expect(rail?.some((s) => s.station === "form")).toBe(false);
  });

  it("clamps a form position to the last station when the form is closed", () => {
    const rail = journeyStationsFrom(known(), "form", { formReachable: false });
    expect(stateOf(rail, "questions")).toBe("current");
  });

  it("gives every station a label", () => {
    const rail = journeyStationsFrom(known(), "estimate", OPEN);
    for (const entry of rail ?? []) {
      expect(entry.label.length).toBeGreaterThan(0);
    }
  });
});

describe("positionFromArtifacts", () => {
  it("starts at the estimate when nothing has arrived", () => {
    expect(positionFromArtifacts(artifacts())).toBe("cis_documents");
  });

  it("advances past the documents once both have arrived", () => {
    expect(
      positionFromArtifacts(
        artifacts({ cisDocumentsReceived: true, statementBatchCount: 1 }),
      ),
    ).toBe("ai_review");
  });

  it("reaches the form once a declaration is recorded", () => {
    expect(
      positionFromArtifacts(
        artifacts({
          cisDocumentsReceived: true,
          statementBatchCount: 1,
          parsedStatementCount: 2,
          answerCount: 3,
          declarationCount: 1,
        }),
      ),
    ).toBe("form");
  });
});

describe("positionFromStep", () => {
  it("maps the estimate steps onto the estimate station", () => {
    expect(positionFromStep("input")).toBe("estimate");
    expect(positionFromStep("result")).toBe("estimate");
    expect(positionFromStep("capture")).toBe("estimate");
  });

  it("maps the two upload steps onto their own stations", () => {
    expect(positionFromStep("cis")).toBe("cis_documents");
    expect(positionFromStep("upload")).toBe("bank_documents");
  });

  it("maps the filing steps onto the form", () => {
    expect(positionFromStep("declaration")).toBe("form");
    expect(positionFromStep("prepare_return")).toBe("form");
  });

  // The two out-of-scope gates are dead ends, not stops on the line. A rail
  // implying more is coming is the opposite of what those screens say.
  it("returns null for the out of scope gates", () => {
    expect(positionFromStep("vat")).toBe(null);
    expect(positionFromStep("region")).toBe(null);
  });
});

describe("furthestPosition", () => {
  // Artefacts win over the step, or the rail walks backwards on a revisit.
  it("takes the later of the two", () => {
    expect(furthestPosition("ai_review", "estimate")).toBe("ai_review");
    expect(furthestPosition("estimate", "questions")).toBe("questions");
  });

  it("takes whichever one is known", () => {
    expect(furthestPosition(null, "questions")).toBe("questions");
    expect(furthestPosition("cis_documents", null)).toBe("cis_documents");
    expect(furthestPosition(null, null)).toBe(null);
  });
});

describe("journeyCaption", () => {
  it("leaves grammatical copy behind when no turnaround is set", () => {
    const caption = journeyCaption("ai_review", null);
    expect(caption).toBe(JOURNEY_STATION_COPY.ai_review.caption);
    expect(caption.endsWith(".")).toBe(true);
  });

  it("appends the turnaround only where we are the ones working", () => {
    expect(journeyCaption("ai_review", "in a few working days")).toContain(
      "in a few working days",
    );
    expect(journeyCaption("cis_documents", "in a few working days")).toBe(
      JOURNEY_STATION_COPY.cis_documents.caption,
    );
  });
});

describe("JOURNEY_STATIONS", () => {
  it("has copy for every station", () => {
    for (const station of JOURNEY_STATIONS) {
      expect(JOURNEY_STATION_COPY[station].label.length).toBeGreaterThan(0);
      expect(JOURNEY_STATION_COPY[station].caption.length).toBeGreaterThan(0);
    }
  });
});
