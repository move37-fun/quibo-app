import { describe, expect, it } from "vitest";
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
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
    aiReviewComplete:
      (over.proposalCount ?? 0) > 0 || over.statementReviewCompleted === true,
    ...over,
  };
}

const known = (over: Partial<JourneyArtifacts> = {}): JourneyKnowledge => ({
  kind: "known",
  artifacts: artifacts(over),
});

const OPEN = { formReachable: true, stepped: false } as const;

function stateOf(
  rail: ReturnType<typeof journeyStationsFrom>,
  station: JourneyStation,
) {
  return rail?.find((entry) => entry.station === station)?.state;
}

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

describe("journeyStationsFrom", () => {
  it("renders nothing when progress is unreadable or has no position", () => {
    expect(journeyStationsFrom({ kind: "unreadable" }, "estimate", OPEN)).toBe(
      null,
    );
    expect(journeyStationsFrom(known(), null, OPEN)).toBe(null);
  });

  it("returns four stations with Documents owning AI review", () => {
    const rail = journeyStationsFrom(known(), "documents", {
      formReachable: false,
      stepped: true,
      here: "documents",
    });

    expect(rail?.map((entry) => entry.station)).toEqual([
      "estimate",
      "documents",
      "questions",
      "form",
    ]);
    expect(rail?.map((entry) => entry.state)).toEqual([
      "done",
      "current",
      "upcoming",
      "upcoming",
    ]);
  });

  it("draws honestly from position alone before a lead exists", () => {
    const rail = journeyStationsFrom({ kind: "no_lead" }, "estimate", OPEN);
    expect(stateOf(rail, "estimate")).toBe("current");
    expect(stateOf(rail, "documents")).toBe("upcoming");
  });

  it("completes Documents only after the required bank statement arrives", () => {
    const cisOnly = journeyStationsFrom(
      known({ cisDocumentsReceived: true }),
      "documents",
      OPEN,
    );
    const bankReceived = journeyStationsFrom(
      known({ statementBatchCount: 1 }),
      "ai_review",
      OPEN,
    );

    expect(stateOf(cisOnly, "documents")).toBe("current");
    expect(stateOf(bankReceived, "documents")).toBe("current");
  });

  it("keeps Form visible but upcoming when the form flow is closed", () => {
    const rail = journeyStationsFrom(known({ answerCount: 1 }), "form", {
      formReachable: false,
      stepped: true,
    });

    expect(rail).toHaveLength(4);
    expect(stateOf(rail, "questions")).toBe("current");
    expect(stateOf(rail, "form")).toBe("upcoming");
    expect(
      rail?.find((entry) => entry.station === "form")?.nav,
    ).toBeUndefined();
  });

  it("marks only the viewed station current and keeps states linear", () => {
    const rail = journeyStationsFrom(
      known({ statementBatchCount: 1, proposalCount: 2 }),
      "questions",
      {
        formReachable: true,
        stepped: true,
        here: "documents",
      },
    );

    expect(rail?.map((entry) => entry.state)).toEqual([
      "done",
      "current",
      "upcoming",
      "upcoming",
    ]);
  });
});

describe("positionFromArtifacts", () => {
  it("starts at Documents once a lead exists", () => {
    expect(positionFromArtifacts(artifacts())).toBe("documents");
    expect(
      positionFromArtifacts(artifacts({ cisDocumentsReceived: true })),
    ).toBe("documents");
  });

  it("advances to AI review when a bank batch arrives", () => {
    expect(positionFromArtifacts(artifacts({ statementBatchCount: 1 }))).toBe(
      "ai_review",
    );
  });

  it("advances through categorisation, answers, and declaration", () => {
    expect(
      positionFromArtifacts(
        artifacts({ statementBatchCount: 1, proposalCount: 1 }),
      ),
    ).toBe("questions");
    expect(
      positionFromArtifacts(
        artifacts({
          statementBatchCount: 1,
          statementReviewCompleted: true,
        }),
      ),
    ).toBe("questions");
    expect(
      positionFromArtifacts(
        artifacts({
          statementBatchCount: 1,
          proposalCount: 1,
          answerCount: 1,
        }),
      ),
    ).toBe("form");
    expect(
      positionFromArtifacts(
        artifacts({
          statementBatchCount: 1,
          proposalCount: 1,
          answerCount: 1,
          declarationCount: 1,
        }),
      ),
    ).toBe("form");
  });

  it("cannot jump over a missing required station", () => {
    expect(
      positionFromArtifacts(
        artifacts({ proposalCount: 2, answerCount: 3, declarationCount: 1 }),
      ),
    ).toBe("documents");
    expect(
      positionFromArtifacts(
        artifacts({ statementBatchCount: 1, answerCount: 3 }),
      ),
    ).toBe("ai_review");
  });
});

describe("calculator and monotone positions", () => {
  it("maps calculator steps onto Estimate or no rail", () => {
    expect(positionFromStep("input")).toBe("estimate");
    expect(positionFromStep("result")).toBe("estimate");
    expect(positionFromStep("capture")).toBe("estimate");
    expect(positionFromStep("vat")).toBe(null);
    expect(positionFromStep("region")).toBe(null);
  });

  it("chooses the later known position", () => {
    expect(furthestPosition("ai_review", "estimate")).toBe("ai_review");
    expect(furthestPosition("estimate", "questions")).toBe("questions");
    expect(furthestPosition(null, "documents")).toBe("documents");
    expect(furthestPosition("documents", null)).toBe("documents");
    expect(furthestPosition(null, null)).toBe(null);
  });
});

describe("journeyCaption", () => {
  it("uses unified Documents copy without claiming optional files exist", () => {
    const caption = journeyCaption(currentEntry("documents", false), null);
    expect(caption).toContain("bank statements");
    expect(caption).toContain("any CIS and credit card statements you have");
  });

  it("appends turnaround only when our work has started", () => {
    expect(
      journeyCaption(currentEntry("ai_review", true), "in a few working days"),
    ).toContain("in a few working days");
    expect(
      journeyCaption(currentEntry("documents", true), "in a few working days"),
    ).toBe(JOURNEY_STATION_COPY.documents.caption);
    expect(
      journeyCaption(currentEntry("ai_review", false), "in a few working days"),
    ).toBe(JOURNEY_STATION_COPY.ai_review.pendingCaption);
  });

  it("never gives Form a filing instruction", () => {
    for (const artifactPresent of [false, true]) {
      const caption = journeyCaption(
        currentEntry("form", artifactPresent),
        null,
      ).toLowerCase();
      for (const verb of ["print", "sign", "post", "file"]) {
        expect(caption).not.toContain(verb);
      }
    }
  });
});

describe("stepPathFor", () => {
  it("maps Documents to the consolidated upload page", () => {
    expect(
      stepPathFor("documents", "tok", {
        stepped: false,
        formReachable: true,
      }),
    ).toBe("/upload/tok");
    expect(
      stepPathFor("documents", "tok", {
        stepped: true,
        formReachable: true,
      }),
    ).toBe("/upload/tok/documents");
  });

  it("gates AI review and Form without hiding their stations", () => {
    expect(
      stepPathFor("ai_review", "tok", {
        stepped: false,
        formReachable: true,
      }),
    ).toBe("/upload/tok#ai-review");
    expect(
      stepPathFor("ai_review", "tok", {
        stepped: true,
        formReachable: true,
      }),
    ).toBe("/upload/tok/documents#ai-review");
    expect(
      stepPathFor("form", "tok", {
        stepped: true,
        formReachable: false,
      }),
    ).toBeNull();
    expect(
      stepPathFor("form", "tok", {
        stepped: true,
        formReachable: true,
      }),
    ).toBe("/upload/tok/return");
  });

  it("percent-encodes tokens", () => {
    expect(
      stepPathFor("documents", "a/b", {
        stepped: true,
        formReachable: true,
      }),
    ).toBe("/upload/a%2Fb/documents");
  });
});

describe("journey navigation", () => {
  it("uses dashboard URLs for a signed-in case without exposing an upload token", () => {
    const rail = journeyStationsFrom(
      known({ statementBatchCount: 1, proposalCount: 1, answerCount: 1 }),
      "form",
      {
        formReachable: true,
        formReady: true,
        stepped: true,
        here: "questions",
        nav: { kind: "session", leadId: "case/1", here: "questions" },
      },
    );
    expect(rail?.find((item) => item.station === "documents")?.nav?.href).toBe(
      "/dashboard/documents?case=case%2F1",
    );
    expect(
      rail?.find((item) => item.station === "questions")?.nav,
    ).toBeUndefined();
    expect(rail?.find((item) => item.station === "form")?.nav?.href).toBe(
      "/dashboard/return?case=case%2F1",
    );
  });
  it("withholds Form while answers remain even if one saved answer moved the position to Form", () => {
    const rail = journeyStationsFrom(
      known({ statementBatchCount: 1, proposalCount: 1, answerCount: 1 }),
      "form",
      {
        formReachable: true,
        formReady: false,
        stepped: true,
        here: "questions",
        nav: { kind: "token", token: "tok", here: "questions" },
      },
    );
    expect(
      rail?.find((entry) => entry.station === "form")?.nav,
    ).toBeUndefined();
  });

  it("links reachable stations but never the current page", () => {
    const rail = journeyStationsFrom(
      known({ statementBatchCount: 1, proposalCount: 1 }),
      "questions",
      {
        formReachable: true,
        stepped: true,
        here: "questions",
        nav: { kind: "token", token: "tok 1", here: "questions" },
      },
    );
    const byId = Object.fromEntries(
      (rail ?? []).map((entry) => [entry.station, entry]),
    );

    expect(byId.documents.nav).toEqual({
      kind: "href",
      href: "/upload/tok%201/documents",
    });
    expect(byId.questions.nav).toBeUndefined();
    expect(byId.form.nav).toBeUndefined();
  });

  it("withholds every station ahead of the current position", () => {
    const rail = journeyStationsFrom(known(), "documents", {
      formReachable: true,
      stepped: true,
      nav: { kind: "token", token: "tok", here: "documents" },
    });
    expect(
      rail
        ?.filter((entry) => entry.nav !== undefined)
        .map((entry) => entry.station),
    ).toEqual([]);
  });
});

describe("JOURNEY_STATIONS", () => {
  it("defines copy for exactly five stations", () => {
    expect(JOURNEY_STATIONS).toEqual([
      "estimate",
      "documents",
      "ai_review",
      "questions",
      "form",
    ]);
    for (const station of JOURNEY_STATIONS) {
      expect(JOURNEY_STATION_COPY[station].label.length).toBeGreaterThan(0);
      expect(JOURNEY_STATION_COPY[station].caption.length).toBeGreaterThan(0);
    }
  });
});

it("blocks stepper Questions and Form links while a new upload is still under review", () => {
  const a = artifacts({
    statementBatchCount: 2,
    proposalCount: 20,
    answerCount: 30,
    declarationCount: 1,
    aiReviewComplete: false,
  });
  expect(positionFromArtifacts(a)).toBe("ai_review");
  const rail = journeyStationsFrom({ kind: "known", artifacts: a }, "form", {
    stepped: true,
    formReachable: true,
    formReady: true,
    nav: { kind: "token", token: "tok", here: "ai_review" },
  });
  expect(
    rail?.find((entry) => entry.station === "questions")?.nav,
  ).toBeUndefined();
  expect(rail?.find((entry) => entry.station === "form")?.nav).toBeUndefined();
});

it("omits the public estimate when an account resumes an existing case", () => {
  const rail = journeyStationsFrom(
    { kind: "known", artifacts: artifacts({}) },
    "documents",
    {
      stepped: true,
      formReachable: true,
      nav: { kind: "session", leadId: "mine", here: "documents" },
      here: "documents",
    },
  );
  expect(rail?.map((entry) => entry.station)).toEqual([
    "documents",
    "questions",
    "form",
  ]);
});

it.each(["token", "session"] as const)(
  "keeps Documents and Questions non-clickable on Form (%s)",
  (kind) => {
    const rail = journeyStationsFrom(
      known({ statementBatchCount: 1, proposalCount: 1, answerCount: 1 }),
      "form",
      {
        formReachable: true,
        formReady: true,
        stepped: true,
        here: "form",
        nav:
          kind === "token"
            ? { kind, token: "tok", here: "form" }
            : { kind, leadId: "case-1", here: "form" },
      },
    );
    expect(rail?.find((entry) => entry.station === "documents")?.label).toBe(
      "Documents",
    );
    expect(rail?.find((entry) => entry.station === "questions")?.label).toBe(
      "Questions",
    );
    expect(
      rail?.find((entry) => entry.station === "documents")?.nav,
    ).toBeUndefined();
    expect(
      rail?.find((entry) => entry.station === "questions")?.nav,
    ).toBeUndefined();
  },
);
