import { describe, expect, it } from "vitest";
import type { Step } from "@/lib/calculator/steps";
import {
  furthestPosition,
  JOURNEY_STATION_COPY,
  JOURNEY_STATIONS,
  type JourneyArtifacts,
  type JourneyKnowledge,
  type JourneyRailModel,
  type JourneyStation,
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
  // Renamed to match what it asserts: the lead row IS the estimate's artefact,
  // so an empty set is already PAST the estimate, at the CIS step.
  it("starts at the CIS step once a lead exists, even with nothing else", () => {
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

  // ⚠️ THE MAPPING THE WHOLE SKIPPED-UPLOADS CASE RIDES ON. `done` is reached
  // whether or not either upload step was used, so this pushes the position to
  // AI review with nothing in hand — which is exactly why the caption is chosen
  // from the artefacts rather than from here.
  it("maps the done screen onto AI review", () => {
    expect(positionFromStep("done")).toBe("ai_review");
  });

  it("maps the filing steps onto the form", () => {
    expect(positionFromStep("declaration")).toBe("form");
    expect(positionFromStep("prepare_return")).toBe("form");
    // The two screens that lead into filing map there too.
    expect(positionFromStep("file_help")).toBe("form");
    expect(positionFromStep("box_guide")).toBe("form");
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

/** A current-station model, for the caption unit tests below. */
function currentEntry(
  station: JourneyStation,
  artifactPresent: boolean,
): JourneyRailModel {
  return {
    station,
    label: JOURNEY_STATION_COPY[station].label,
    state: "current",
    artifactPresent,
  };
}

describe("journeyCaption", () => {
  it("leaves grammatical copy behind when no turnaround is set", () => {
    const caption = journeyCaption(currentEntry("ai_review", true), null);
    expect(caption).toBe(JOURNEY_STATION_COPY.ai_review.caption);
    expect(caption.endsWith(".")).toBe(true);
  });

  it("appends the turnaround only where we are the ones working", () => {
    expect(
      journeyCaption(currentEntry("ai_review", true), "in a few working days"),
    ).toContain("in a few working days");
    expect(
      journeyCaption(
        currentEntry("cis_documents", true),
        "in a few working days",
      ),
    ).toBe(JOURNEY_STATION_COPY.cis_documents.caption);
  });

  // ⚠️ THE SECOND HALF OF THE CRITICAL FIX. "We usually come back to you in a
  // few working days" under a station where nothing has arrived is the same
  // class of untruth as the caption it would follow, so the turnaround is gated
  // on the artefact as well as on `awaitsUs`.
  it("withholds the turnaround while the station's artefact is absent", () => {
    const caption = journeyCaption(
      currentEntry("ai_review", false),
      "in a few working days",
    );
    expect(caption).toBe(JOURNEY_STATION_COPY.ai_review.pendingCaption);
    expect(caption).not.toContain("come back to you");
  });

  it("falls back to the ordinary caption where a station has no pending wording", () => {
    // These four captions are instructions, so they are already true with
    // nothing in hand. `pendingCaption: null` is the deliberate record of that.
    for (const station of [
      "estimate",
      "cis_documents",
      "bank_documents",
      "questions",
    ] as const) {
      expect(JOURNEY_STATION_COPY[station].pendingCaption).toBe(null);
      expect(journeyCaption(currentEntry(station, false), null)).toBe(
        JOURNEY_STATION_COPY[station].caption,
      );
    }
  });
});

/**
 * WHAT A REAL SUBBIE READS ON A REAL PATH, station AND sentence together.
 *
 * ⚠️ THE GAP THIS CLOSES. Every other test in this branch checks a state or a
 * position; the component test runs on a hand-written fixture and the page
 * tests stub the rail out entirely. So nothing asserted the CAPTION a person
 * would actually see, and two false sentences reached a customer-facing screen:
 * "they're safe with us and in the queue to be checked" to a subbie who skipped
 * every upload, and "your return is ready to check, print, sign and post" off a
 * single answered card, rendered directly above the questions still being asked.
 *
 * Each persona is fed through the SAME two feeders the real surfaces use —
 * `positionFromStep` for the calculator, `positionFromArtifacts` for the server
 * pages, combined by `furthestPosition` — so a change to any of them shows up
 * here as a changed sentence rather than a changed enum.
 */
describe("what a subbie actually reads", () => {
  const COPY = JOURNEY_STATION_COPY;

  const PERSONAS: {
    name: string;
    /** Null for the server pages, which have no calculator step. */
    step: Step | null;
    /** Null before capture: no lead, so genuinely nothing to know. */
    artifacts: JourneyArtifacts | null;
    station: JourneyStation;
    caption: string | null;
  }[] = [
    {
      // ⚠️ THE DEFAULT CALCULATOR PATH. Both upload steps are skippable, and
      // `positionFromStep("done")` returns `ai_review` regardless, so the
      // position says "AI review" while we hold nothing at all.
      name: "skipped both uploads, sitting on the done screen",
      step: "done",
      artifacts: artifacts(),
      station: "ai_review",
      caption: COPY.ai_review.pendingCaption,
    },
    {
      name: "sent CIS statements, skipped the bank step, on the done screen",
      step: "done",
      artifacts: artifacts({ cisDocumentsReceived: true }),
      station: "ai_review",
      caption: COPY.ai_review.pendingCaption,
    },
    {
      // On /upload/[token] there is no step, so the artefacts alone place them.
      name: "sent CIS statements, nothing else, on their upload link",
      step: null,
      artifacts: artifacts({ cisDocumentsReceived: true }),
      station: "bank_documents",
      caption: COPY.bank_documents.caption,
    },
    {
      name: "sent everything and the statements have been parsed",
      step: null,
      artifacts: artifacts({
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        parsedStatementCount: 3,
      }),
      station: "questions",
      caption: COPY.questions.caption,
    },
    {
      // ⚠️ THE WORST OF THE TWO. `positionFromArtifacts` returns the station
      // AFTER the furthest artefact, and the `questions` artefact is ANY single
      // answer row, so one answered card puts the position on `form`. No return
      // exists, no declaration exists, and on both questions pages this renders
      // above the questions still being asked.
      name: "answered exactly one question",
      step: null,
      artifacts: artifacts({
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        parsedStatementCount: 3,
        answerCount: 1,
      }),
      station: "form",
      caption: COPY.form.pendingCaption,
    },
    {
      // The other direction: the pending wording must not over-fire. A recorded
      // declaration IS a prepared return, so the claim is true here.
      name: "answered everything, with a declaration recorded",
      step: null,
      artifacts: artifacts({
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        parsedStatementCount: 3,
        answerCount: 6,
        declarationCount: 1,
      }),
      station: "form",
      caption: COPY.form.caption,
    },
    {
      name: "pre-capture, on the calculator's first screen",
      step: "input",
      artifacts: null,
      station: "estimate",
      caption: COPY.estimate.caption,
    },
  ];

  for (const persona of PERSONAS) {
    it(`${persona.name}: is at ${persona.station} and reads the right sentence`, () => {
      const knowledge: JourneyKnowledge = persona.artifacts
        ? { kind: "known", artifacts: persona.artifacts }
        : { kind: "no_lead" };
      const position = furthestPosition(
        persona.step ? positionFromStep(persona.step) : null,
        persona.artifacts ? positionFromArtifacts(persona.artifacts) : null,
      );

      const rail = journeyStationsFrom(knowledge, position, OPEN);
      const current = rail?.find((s) => s.state === "current");

      expect(current?.station).toBe(persona.station);
      // Non-null so a missing current entry fails loudly rather than comparing
      // undefined to undefined.
      expect(current).toBeTruthy();
      if (!current) return;
      expect(journeyCaption(current, null)).toBe(persona.caption);
    });
  }
});

describe("JOURNEY_STATIONS", () => {
  it("has copy for every station", () => {
    for (const station of JOURNEY_STATIONS) {
      expect(JOURNEY_STATION_COPY[station].label.length).toBeGreaterThan(0);
      expect(JOURNEY_STATION_COPY[station].caption.length).toBeGreaterThan(0);
    }
  });
});

describe("journeyStationsFrom — navigation", () => {
  const navOf = (
    rail: ReturnType<typeof journeyStationsFrom>,
    station: string,
  ) => rail?.find((s) => s.station === station)?.nav;

  // The default is what every surface that passes no source gets, including
  // app/estimate/[token] and app/dashboard/questions. Silence, not links.
  it("gives no station a destination when no source is passed", () => {
    const rail = journeyStationsFrom(known(), "questions", OPEN);
    for (const entry of rail ?? []) expect(entry.nav).toBeUndefined();
  });

  it("links the three stations that have a page of their own", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "token", token: "tok 1", here: "cis_documents" },
    });
    expect(navOf(rail, "bank_documents")).toEqual({
      kind: "href",
      href: "/upload/tok%201/bank",
    });
    expect(navOf(rail, "questions")).toEqual({
      kind: "href",
      href: "/upload/tok%201/questions",
    });
  });

  // A wait and a surface behind the dashboard: neither is a page the rail can
  // open, so neither may look like one.
  it("never links estimate, ai_review or form", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "token", token: "tok-1", here: "cis_documents" },
    });
    expect(navOf(rail, "estimate")).toBeUndefined();
    expect(navOf(rail, "ai_review")).toBeUndefined();
    expect(navOf(rail, "form")).toBeUndefined();
  });

  // Standing on a page, the station for that page is where you already are.
  it("does not link the station whose page is being drawn", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "token", token: "tok-1", here: "bank_documents" },
    });
    expect(navOf(rail, "bank_documents")).toBeUndefined();
    expect(navOf(rail, "cis_documents")).toEqual({
      kind: "href",
      href: "/upload/tok-1",
    });
  });

  // ⚠️ THE ONE THAT PREVENTS A LINK INTO A 404. /upload/[token]/questions 404s
  // while EXPENSE_TAXONOMY_SIGNED_OFF is false and while nothing has been
  // derived to ask. A rail that opens a 404 is worse than a rail that opens
  // nothing.
  it("withholds the questions link until the position reaches it", () => {
    const rail = journeyStationsFrom(known(), "cis_documents", {
      formReachable: true,
      nav: { kind: "token", token: "tok-1", here: "cis_documents" },
    });
    expect(navOf(rail, "questions")).toBeUndefined();
  });

  // The calculator holds no token and must never be given one, so its stations
  // describe a POST rather than a path.
  it("describes a resume POST when the source holds only a lead id", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "resume", leadId: "lead-1" },
    });
    expect(navOf(rail, "cis_documents")).toEqual({
      kind: "resume",
      to: "page",
      leadId: "lead-1",
    });
    expect(navOf(rail, "bank_documents")).toEqual({
      kind: "resume",
      to: "bank",
      leadId: "lead-1",
    });
    expect(navOf(rail, "questions")).toEqual({
      kind: "resume",
      to: "questions",
      leadId: "lead-1",
    });
  });

  // No token may appear anywhere in a resume descriptor: that is the whole
  // reason the two shapes differ.
  it("puts no token in a resume descriptor", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "questions", {
      formReachable: true,
      nav: { kind: "resume", leadId: "lead-1" },
    });
    expect(JSON.stringify(rail)).not.toContain("/upload/");
  });
});
