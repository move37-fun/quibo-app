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
  stepPathFor,
} from "./stations";

function artifacts(over: Partial<JourneyArtifacts> = {}): JourneyArtifacts {
  return {
    cisDocumentsReceived: false,
    cisSkipped: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
    ...over,
  };
}

const known = (over: Partial<JourneyArtifacts> = {}): JourneyKnowledge => ({
  kind: "known",
  artifacts: artifacts(over),
});

const OPEN = { formReachable: true, stepped: false };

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
      stepped: false,
    });
    expect(rail?.some((s) => s.station === "form")).toBe(false);
  });

  it("clamps a form position to the last station when the form is closed", () => {
    const rail = journeyStationsFrom(known(), "form", {
      formReachable: false,
      stepped: false,
    });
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
          proposalCount: 2,
          answerCount: 3,
          declarationCount: 1,
        }),
      ),
    ).toBe("form");
  });

  it("rests on the review step until categorisation has produced something", () => {
    // Twelve failed card statements wrote twelve parsed_statements rows and
    // produced no proposals. The subbie is still on the review step.
    //
    // ⚠️ THIS TEST DOES NOT, ON ITS OWN, PROVE THE REGRESSION IS FIXED, and it
    // was renamed on 15 Sep 2026 because its old title claimed it did.
    // `positionFromArtifacts` has never had a concept of a "failed parse": it
    // only ever saw a count, so `proposalCount: 0` resting on `ai_review` was
    // true before the fix as well. What actually changed is WHICH TABLE that
    // count comes from, one layer down.
    //
    // The real regression proof is in `lib/case-status/store.test.ts`, which
    // pins the queried table name to `categorize_proposals` rather than merely
    // asserting a zero. If you are here to check that a failed parse cannot
    // advance the rail, read that test, not this one.
    expect(
      positionFromArtifacts(
        artifacts({
          cisDocumentsReceived: true,
          statementBatchCount: 1,
          proposalCount: 0,
        }),
      ),
    ).toBe("ai_review");
  });

  it("advances to questions once categorisation has produced something", () => {
    expect(
      positionFromArtifacts(
        artifacts({
          cisDocumentsReceived: true,
          statementBatchCount: 1,
          proposalCount: 9,
        }),
      ),
    ).toBe("questions");
  });

  it("advances to questions when review completed without proposals", () => {
    expect(
      positionFromArtifacts(
        artifacts({
          cisDocumentsReceived: true,
          statementBatchCount: 1,
          statementReviewCompleted: true,
        }),
      ),
    ).toBe("questions");
  });
});

// Stage 1 narrowed `Step` to the five pre-capture steps: "input", "result",
// "vat", "region" and "capture". Everything past "capture" (the CIS/bank-
// statement uploads, "done", "file_help", "box_guide", "declaration" and
// "prepare_return") now lives only behind the tokenised /upload/[token] link,
// so positionFromStep has no arms left for them — the cases that used to
// cover those mappings are gone rather than repointed.
describe("positionFromStep", () => {
  it("maps the estimate steps onto the estimate station", () => {
    expect(positionFromStep("input")).toBe("estimate");
    expect(positionFromStep("result")).toBe("estimate");
    expect(positionFromStep("capture")).toBe("estimate");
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
    // The two "sitting on the done screen" personas that used to open this list
    // are gone: Stage 1 narrowed the calculator's `Step` union to the five
    // pre-capture steps, and "done" (along with every other post-capture
    // screen) no longer exists there — that whole journey now lives only
    // behind the tokenised /upload/[token] link, which the `step: null`
    // personas below already cover via `positionFromArtifacts` alone.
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
        proposalCount: 3,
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
        proposalCount: 3,
        answerCount: 1,
      }),
      station: "form",
      caption: COPY.form.pendingCaption,
    },
    {
      // The other direction: the pending wording must not over-fire. The
      // caption claims only that they confirmed their return is accurate, and
      // a recorded declaration IS that confirmation, so it is true here.
      name: "answered everything, with a declaration recorded",
      step: null,
      artifacts: artifacts({
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 3,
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

/**
 * THE RAIL MAY NOT TELL ANYONE TO FILE, in either of its `form` states.
 *
 * The rail is a position summary and has no access to payment state, so on
 * `/upload/<token>/return` it is drawn directly above a document stamped
 * `PREVIEW: not for filing`. "Your return is ready to check, print, sign and
 * post" rendered there instructed an unpaid reader to do the one thing the
 * watermark exists to prevent, and it reached that screen because the only
 * assertions on the rail were about which circle was `current`.
 *
 * Both states are covered, because both are reachable on that page: a subbie
 * arriving with no declaration, and one who already has one on record (anyone
 * who declared and then came back on their link). The sentences are read
 * through the same feeders the real surfaces use, so this fails on the copy a
 * person would actually see rather than on a constant.
 */
describe("the form station never instructs a reader to file", () => {
  /** The verbs that turn a position summary into a filing instruction. */
  const FILING_INSTRUCTIONS = ["print", "sign", "post", "file"];

  const FORM_STATES: { name: string; artifacts: JourneyArtifacts }[] = [
    {
      // The unpaid preview: everything answered, nothing declared. The figure
      // gate on the close page guarantees this state renders there.
      name: "everything answered, no declaration yet",
      artifacts: artifacts({
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 3,
        answerCount: 6,
      }),
    },
    {
      name: "a declaration already on record",
      artifacts: artifacts({
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 3,
        answerCount: 6,
        declarationCount: 1,
      }),
    },
  ];

  for (const state of FORM_STATES) {
    it(`${state.name}: reads a sentence with no filing instruction in it`, () => {
      const rail = journeyStationsFrom(
        { kind: "known", artifacts: state.artifacts },
        positionFromArtifacts(state.artifacts),
        OPEN,
      );
      const current = rail?.find((s) => s.state === "current");
      expect(current?.station).toBe("form");
      expect(current).toBeTruthy();
      if (!current) return;

      const sentence = journeyCaption(current, null).toLowerCase();
      for (const instruction of FILING_INSTRUCTIONS) {
        expect(sentence, `caption instructs "${instruction}"`).not.toContain(
          instruction,
        );
      }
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
      stepped: false,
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
      stepped: false,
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
      stepped: false,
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
      stepped: false,
      nav: { kind: "token", token: "tok-1", here: "cis_documents" },
    });
    expect(navOf(rail, "questions")).toBeUndefined();
  });

  /**
   * FIX 1, 15 Sep 2026. This used to be special-cased to `questions` alone;
   * it is now a general rule, so a station with no special 404 reason of its
   * own — `bank_documents` and `ai_review` here — is withheld too, whenever
   * it sits ahead of the position. `bank_documents` is servable REGARDLESS of
   * position since this same fix (see step-guard.test.ts), but the rail still
   * does not advertise it ahead of where the subbie has got to.
   */
  it("withholds a link for ANY station ahead of the position, not just questions", () => {
    const rail = journeyStationsFrom(known(), "cis_documents", {
      formReachable: true,
      stepped: true,
      nav: { kind: "token", token: "tok-1", here: "cis_documents" },
    });
    expect(navOf(rail, "bank_documents")).toBeUndefined();
    expect(navOf(rail, "ai_review")).toBeUndefined();
  });
});

describe("a recorded CIS skip", () => {
  const base = {
    cisDocumentsReceived: false,
    cisSkipped: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };

  it("moves the position past the CIS station", () => {
    expect(positionFromArtifacts(base)).toBe("cis_documents");
    expect(positionFromArtifacts({ ...base, cisSkipped: true })).toBe(
      "bank_documents",
    );
  });

  it("does NOT mark the CIS station as done", () => {
    const stations = journeyStationsFrom(
      { kind: "known", artifacts: { ...base, cisSkipped: true } },
      "bank_documents",
      { formReachable: false, stepped: true },
    );
    const cis = stations?.find((s) => s.station === "cis_documents");
    expect(cis?.state).toBe("passed_without_sending");
    expect(cis?.artifactPresent).toBe(false);
  });

  it("is outranked by real documents arriving later, in the RAIL", () => {
    // ⚠️ THIS ASSERTION DOES NOT REACH `stationPassed`. Its path is
    // `journeyStationsFrom` -> `state` -> `hasArtifact`, so it pins the rail's
    // behaviour (a real document still reads "done" even when a skip was also
    // recorded) and NOT the predicate's internal ordering. Review round 1
    // established that by mutation: flipping `stationPassed` to check the skip
    // first and return early leaves this test green. The ordering is pinned
    // directly below instead, in the block that owns the behaviour.
    const stations = journeyStationsFrom(
      {
        kind: "known",
        artifacts: { ...base, cisSkipped: true, cisDocumentsReceived: true },
      },
      "bank_documents",
      { formReachable: false, stepped: true },
    );
    expect(stations?.find((s) => s.station === "cis_documents")?.state).toBe(
      "done",
    );
  });

  it("consults the artefact BEFORE the skip, so a real document still ranks", () => {
    // The ordering inside `stationPassed`, pinned where it lives. A mutant that
    // checks `cisSkipped` first and returns it for the CIS station answers
    // `bank_documents` here too, so the discriminating case is the one where the
    // two rules DISAGREE: a subbie who sent CIS statements and never skipped.
    // Checking the skip first would ignore the artefact and hold them at
    // `cis_documents`.
    expect(positionFromArtifacts({ ...base, cisDocumentsReceived: true })).toBe(
      "bank_documents",
    );
  });

  it("never moves the position backwards when a later artefact exists", () => {
    expect(
      positionFromArtifacts({ ...base, cisSkipped: true, answerCount: 3 }),
    ).toBe("form");
  });
});

describe("stepPathFor", () => {
  it("puts CIS on the index page while the stepped journey is off", () => {
    expect(
      stepPathFor("cis_documents", "tok", {
        stepped: false,
        formReachable: true,
      }),
    ).toBe("/upload/tok");
  });

  it("puts CIS on its own segment once the stepped journey is on", () => {
    expect(
      stepPathFor("cis_documents", "tok", {
        stepped: true,
        formReachable: true,
      }),
    ).toBe("/upload/tok/cis");
  });

  it("offers the AI review step only while the stepped journey is on", () => {
    expect(
      stepPathFor("ai_review", "tok", { stepped: false, formReachable: true }),
    ).toBeNull();
    expect(
      stepPathFor("ai_review", "tok", { stepped: true, formReachable: true }),
    ).toBe("/upload/tok/review");
  });

  it("has no page for the estimate in either world", () => {
    for (const stepped of [true, false]) {
      expect(
        stepPathFor("estimate", "tok", { stepped, formReachable: true }),
      ).toBeNull();
    }
  });

  it("offers the close only while the stepped journey is on", () => {
    // Stage 4 gave `form` a page. It exists in the tree in both worlds, but it
    // 404s while the flag is off, so advertising it unstepped would hand a
    // subbie a link to nothing — the same rule `ai_review` already follows.
    expect(
      stepPathFor("form", "tok", { stepped: false, formReachable: true }),
    ).toBeNull();
    expect(
      stepPathFor("form", "tok", { stepped: true, formReachable: true }),
    ).toBe("/upload/tok/return");
  });

  it("offers the close only while the PAPER-POST flow is open too", () => {
    // ⛔ THE HALF THAT WAS MISSING UNTIL 16 SEP 2026. `/upload/<token>/return`
    // gates on `TOKEN_JOURNEY_STEPPED` AND `PAPER_POST_FLOW_ENABLED`, and the
    // second is default-closed — so on `stepped` alone this handed the
    // redirector and the questions step's Next a path the page 404s.
    expect(
      stepPathFor("form", "tok", { stepped: true, formReachable: false }),
    ).toBeNull();
    // And it is genuinely a conjunction: neither flag alone opens it.
    expect(
      stepPathFor("form", "tok", { stepped: false, formReachable: true }),
    ).toBeNull();
    expect(
      stepPathFor("form", "tok", { stepped: true, formReachable: true }),
    ).toBe("/upload/tok/return");
  });

  it("leaves every OTHER station's path untouched by formReachable", () => {
    // The option must not leak beyond the one station it describes: withholding
    // `/bank` or `/questions` because the close is dark would strand a subbie
    // mid-journey, which is a worse failure than the one it fixes.
    const shut = { stepped: true, formReachable: false } as const;
    expect(stepPathFor("cis_documents", "tok", shut)).toBe("/upload/tok/cis");
    expect(stepPathFor("bank_documents", "tok", shut)).toBe("/upload/tok/cis");
    expect(stepPathFor("ai_review", "tok", shut)).toBe("/upload/tok/review");
    expect(stepPathFor("questions", "tok", shut)).toBe("/upload/tok/questions");
  });

  it("percent-encodes the token in every path it returns", () => {
    expect(
      stepPathFor("bank_documents", "a/b", {
        stepped: true,
        formReachable: true,
      }),
    ).toBe("/upload/a%2Fb/cis");
    // The close too: it is the one path a subbie reaches holding a card, so a
    // token that survived encoding everywhere else must survive here as well.
    expect(
      stepPathFor("form", "a/b", { stepped: true, formReachable: true }),
    ).toBe("/upload/a%2Fb/return");
  });
});

describe("journeyStationsFrom with `here`", () => {
  // The brief's snippet named this field `parsedStatementCount`; the real
  // `JourneyArtifacts` calls it `proposalCount` and also requires `cisSkipped`
  // (verified against lib/journey/stations.ts before writing this test).
  const knowledge = {
    kind: "known" as const,
    artifacts: {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      proposalCount: 0,
      answerCount: 0,
      declarationCount: 0,
      cisSkipped: false,
    },
  };

  it("marks the station you are on, not the furthest you have reached", () => {
    // Bank statements have arrived, so the artefacts put the position at
    // `ai_review` — but the subbie is standing on the CIS page.
    const stations = journeyStationsFrom(knowledge, "ai_review", {
      formReachable: false,
      stepped: true,
      here: "cis_documents",
      nav: { kind: "token", token: "tok", here: "cis_documents" },
    });

    const byId = Object.fromEntries(
      (stations ?? []).map((s) => [s.station, s]),
    );
    expect(byId.cis_documents.state).toBe("current");
    expect(byId.bank_documents.state).toBe("done");
    // ⛔ BY NAME, NEVER `not.toBe("upcoming")`. `ai_review` is where the
    // position sits, which means nothing has reached it yet —
    // `positionFromArtifacts` returns the station AFTER the furthest artefact.
    // A subbie who simply has not got there is not a subbie who SKIPPED it, and
    // `passed_without_sending` is drawn as a dashed hollow bar saying exactly
    // that. The old assertion was satisfied by that wrong answer.
    expect(byId.ai_review.state).toBe("upcoming");
    expect(byId.questions.state).toBe("upcoming");
  });

  it("still marks a held artefact done when the reader stands behind it and the position is clamped", () => {
    // Every artefact is in, so `positionFromArtifacts` clamps to the last
    // station: `reached` lands ON a station that DOES hold its artefact,
    // rather than one station past the furthest. The artefact-first rule has
    // to answer that case as well as the ordinary one.
    const everything = {
      kind: "known" as const,
      artifacts: {
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 3,
        answerCount: 6,
        declarationCount: 1,
        cisSkipped: false,
      },
    };
    const stations = journeyStationsFrom(
      everything,
      positionFromArtifacts(everything.artifacts),
      {
        // Closed, so `form` is not drawn at all and the clamp lands on
        // `questions` — the station that is both `reached` and held.
        formReachable: false,
        stepped: true,
        here: "cis_documents",
      },
    );
    const byId = Object.fromEntries(
      (stations ?? []).map((s) => [s.station, s]),
    );
    expect(byId.cis_documents.state).toBe("current");
    expect(byId.bank_documents.state).toBe("done");
    expect(byId.ai_review.state).toBe("done");
    expect(byId.questions.state).toBe("done");
  });

  it("still marks a genuinely skipped station as skipped", () => {
    // The state the artefact-first rule must not swallow: the subbie told us
    // they have no CIS statements, so the position moved past that station
    // with nothing to show for it. Standing further down the line, that
    // station is `passed_without_sending` and not `done`.
    const skipped = {
      kind: "known" as const,
      artifacts: {
        cisDocumentsReceived: false,
        cisSkipped: true,
        statementBatchCount: 1,
        proposalCount: 0,
        answerCount: 0,
        declarationCount: 0,
      },
    };
    const stations = journeyStationsFrom(
      skipped,
      positionFromArtifacts(skipped.artifacts),
      { formReachable: false, stepped: true, here: "ai_review" },
    );
    const byId = Object.fromEntries(
      (stations ?? []).map((s) => [s.station, s]),
    );
    expect(byId.cis_documents.state).toBe("passed_without_sending");
    expect(byId.bank_documents.state).toBe("done");
    expect(byId.ai_review.state).toBe("current");
  });

  it("does not self-link either document marker on the consolidated page", () => {
    const stations = journeyStationsFrom(knowledge, "ai_review", {
      formReachable: false,
      stepped: true,
      here: "cis_documents",
      nav: { kind: "token", token: "tok", here: "cis_documents" },
    });
    const byId = Object.fromEntries(
      (stations ?? []).map((s) => [s.station, s]),
    );
    expect(byId.bank_documents.nav).toBeUndefined();
    expect(byId.cis_documents.nav).toBeUndefined();
    expect(byId.ai_review.nav).toBeDefined();
  });

  it("is unchanged when no `here` is given", () => {
    const without = journeyStationsFrom(knowledge, "bank_documents", {
      formReachable: false,
      stepped: true,
    });
    expect(without?.find((s) => s.state === "current")?.station).toBe(
      "bank_documents",
    );
  });
});
