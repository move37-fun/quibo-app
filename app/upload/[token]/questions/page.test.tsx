// @vitest-environment jsdom

/**
 * The token-scoped review surface.
 *
 * The cases that matter here are the ones where getting it wrong is silent:
 * which ownership proof reaches the answer-posting components, which owner the
 * per-person artefacts are read under, and whether a bad token is
 * distinguishable from a good one. The card rendering itself is
 * `ExpenseFormPage`'s own tested behaviour and is stubbed out, so these cases
 * speak only to what this page decides.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asProposal } from "@/lib/expense-categorize/types";
import type { JourneyArtifacts } from "@/lib/journey/stations";
import type { CaseProposals } from "@/lib/live-questions/case-proposals";
import type { Vehicle } from "@/lib/live-questions/method-lock";

const state = vi.hoisted(() => ({
  leadId: "lead-from-token" as string | null,
  taxYear: "2025/26" as string | null,
  scopes: new Map<string, string | null>() as ReadonlyMap<
    string,
    string | null
  > | null,
  taxonomySignedOff: true,
  stepped: false,
  /**
   * `PAPER_POST_FLOW_ENABLED`, which the ending's Next needs ALONGSIDE
   * `stepped`: `/upload/<token>/return` gates on both, so a Next offered on the
   * journey flag alone sent a finished subbie to a hard 404 (fixed 16 Sep 2026).
   * Default FALSE, matching the unset env every other suite in this repo runs
   * under, so a test that wants the Next has to ask for both flags by name.
   */
  paperPost: false,
  /**
   * The stored answers `deriveReviewSurface` scopes and then builds questions
   * from. Empty by default, which is the state every pre-existing test in this
   * file was written against: nothing answered, so every unconditional question
   * is outstanding and the page never reaches its ending.
   */
  answers: [] as unknown[],
  cisStatus: "not_required" as "not_required" | "waiting" | "ready",
  cisConfirmed: false,
  // Annotated with the real type rather than a hand-kept copy of its fields:
  // a structural cast cannot drift loudly, which is how three sibling files
  // silently lost the ability to represent a subbie who skipped the CIS step.
  artefacts: null as JourneyArtifacts | null,
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
// Distinguishable from notFound's throw so a test can assert WHICH one fired,
// and carries the target in the message so a wrong destination fails loudly
// rather than merely "some redirect happened".
const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
);
vi.mock("next/navigation", () => ({
  notFound,
  redirect: redirectMock,
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/config/expense-categories", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/expense-categories")>();
  return {
    ...actual,
    get EXPENSE_TAXONOMY_SIGNED_OFF() {
      return state.taxonomySignedOff;
    },
  };
});

vi.mock("@/config/token-journey", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/token-journey")>();
  return {
    ...actual,
    get TOKEN_JOURNEY_STEPPED() {
      return state.stepped;
    },
  };
});

vi.mock("@/config/paper-post", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/paper-post")>();
  return {
    ...actual,
    get PAPER_POST_FLOW_ENABLED() {
      return state.paperPost;
    },
  };
});

// Keep ordinary question tests on a finished AI job; guard tests override it.
const loadCaseArtefacts = vi.hoisted(() =>
  vi.fn(async (): Promise<JourneyArtifacts | null> => null),
);
vi.mock("@/lib/case-status/store", () => ({ loadCaseArtefacts }));

const findLeadForUnexpiredToken = vi.hoisted(() =>
  vi.fn(async (_token: string) => null as string | null),
);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findLeadForUnexpiredToken }),
}));

const taxYearFor = vi.hoisted(() =>
  vi.fn(async (_leadId: string) => null as string | null),
);
vi.mock("@/lib/leads/store", () => ({
  // `nameFor` is read by the journey header this page now renders above the rail.
  getLeadStore: () => ({ taxYearFor, nameFor: async () => "Dave Smith" }),
}));

// The station-visit door: records that a lead opened this page, independent of
// any artefact it may go on to create.
vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

const listMethodLocks = vi.hoisted(() => vi.fn(async (_owner: unknown) => []));
const listVehicles = vi.hoisted(() =>
  vi.fn(async (_owner: unknown): Promise<Vehicle[]> => []),
);
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: async () => state.answers,
    listAnswerScopes: async () => state.scopes,
    listMethodLocks,
    listVehicles,
  }),
}));

// Default: no categorised batch — which is the state a real subbie is in for
// the first minutes after uploading, and the one where the UNCONDITIONAL
// questions are the whole form. That is exactly what "everything doable with
// the token" has to cover. A `vi.fn()` rather than a fixed async function so
// the Task 5 "blocked family" test below can override just its own return
// value.
const loadCaseProposals = vi.hoisted(() =>
  vi.fn(async (): Promise<CaseProposals> => ({ kind: "none" as const })),
);
const getCisReviewDraft = vi.hoisted(() =>
  vi.fn(
    async (_leadId: string): Promise<unknown> => ({ status: "not_required" }),
  ),
);
vi.mock("@/lib/cis-documents/review", () => ({
  getCisReviewDraft: (leadId: string) => getCisReviewDraft(leadId),
}));
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals,
}));

// Chrome and heavy children stubbed to their contract: what ownership proof
// were they handed, and which questions did the runner get?
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/dashboard/StatementOpener", () => ({
  StatementOpenerProvider: ({
    children,
    batchId,
  }: {
    children: React.ReactNode;
    batchId: string | null;
  }) => (
    <div data-testid="opener" data-batch={batchId ?? "none"}>
      {children}
    </div>
  ),
}));
vi.mock("@/components/dashboard/MissingMerchantsNotice", () => ({
  MissingMerchantsNotice: () => null,
}));
vi.mock("@/components/dashboard/ExpenseFormPage", () => ({
  ExpenseFormPage: ({
    ownership,
    presentation,
    form,
    manualVanEligible,
    remainingQuestions,
    requiredQuestions,
    continuationBlockedReason,
    externallyHandledQuestions,
    nextStepHref,
    vanSetup,
  }: {
    ownership: { kind: string; token?: string };
    presentation?: string;
    form: { manualCosts: readonly { workPence: number }[] };
    manualVanEligible?: boolean;
    remainingQuestions?: readonly { id: string }[];
    requiredQuestions?: readonly { id: string }[];
    continuationBlockedReason?: string;
    externallyHandledQuestions?: readonly { id: string }[];
    nextStepHref?: string;
    vanSetup?: { decided: boolean };
  }) => (
    <div
      data-testid="expense-form"
      data-kind={ownership.kind}
      data-token={ownership.token ?? ""}
      data-presentation={presentation ?? "cards"}
      data-manual-total={form.manualCosts.reduce(
        (sum, item) => sum + item.workPence,
        0,
      )}
      data-van-eligible={String(manualVanEligible)}
      data-runner-count={remainingQuestions?.length}
      data-required-count={requiredQuestions?.length}
      data-blocked-reason={continuationBlockedReason}
      data-external-count={externallyHandledQuestions?.length}
      data-next-step={nextStepHref ?? ""}
      data-van-decided={String(vanSetup?.decided)}
    />
  ),
  statementSweepCards: (form: {
    cards: readonly {
      id: string;
      status: string;
      askedBelow: boolean;
      fields: readonly { questionId: string | null }[];
    }[];
  }) =>
    form.cards.filter(
      (card) =>
        card.id !== "additional_expenses" &&
        card.status === "needs_answer" &&
        !card.askedBelow &&
        !card.fields.some((field) =>
          field.questionId?.startsWith("confirm_batch:"),
        ),
    ),
}));
vi.mock("@/components/dashboard/QuestionRunner", () => ({
  LiveQuestionsFlow: ({
    ownership,
    initialQuestions,
  }: {
    ownership: { kind: string };
    initialQuestions: readonly { kind: string }[];
  }) => (
    <div
      data-testid="runner"
      data-kind={ownership.kind}
      data-kinds={initialQuestions.map((q) => q.kind).join(",")}
    />
  ),
}));
vi.mock("@/components/upload/NextStepsPanel", () => ({
  NextStepsPanel: () => <div data-testid="next-steps" />,
}));

import { recordStationVisit } from "@/lib/events/station-visit";
import TokenQuestionsPage from "./page";

async function renderPage(token = "tok-good") {
  return render(
    await TokenQuestionsPage({ params: Promise.resolve({ token }) }),
  );
}

// Keep client-side status requests offline unless a test supplies a response.
const fetchMock = vi.fn();

beforeEach(() => {
  state.leadId = "lead-from-token";
  state.taxYear = "2025/26";
  state.scopes = new Map();
  state.taxonomySignedOff = true;
  state.stepped = false;
  state.paperPost = false;
  state.answers = [];
  state.cisStatus = "not_required";
  state.cisConfirmed = false;
  state.artefacts = {
    aiReviewComplete: true,
    cisDocumentsReceived: true,
    statementBatchCount: 1,
    proposalCount: 1,
    answerCount: 0,
    declarationCount: 0,
  };
  loadCaseArtefacts.mockReset().mockImplementation(async () => state.artefacts);
  notFound.mockClear();
  redirectMock.mockClear();
  findLeadForUnexpiredToken
    .mockReset()
    .mockImplementation(async () => state.leadId);
  taxYearFor.mockReset().mockImplementation(async () => state.taxYear);
  listMethodLocks.mockClear();
  listVehicles.mockClear();
  loadCaseProposals.mockReset().mockResolvedValue({ kind: "none" as const });
  getCisReviewDraft.mockReset().mockImplementation(async () => ({
    status: state.cisStatus,
    reconciledFiles: state.cisStatus === "ready" ? 12 : 0,
    confirmed: state.cisConfirmed,
  }));
  vi.mocked(recordStationVisit).mockClear();
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(cleanup);

describe("/upload/[token]/questions — the review surface on a token", () => {
  it("starts independent question reads while the artefact gate is loading", async () => {
    let release: ((value: JourneyArtifacts | null) => void) | undefined;
    loadCaseArtefacts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const loading = TokenQuestionsPage({
      params: Promise.resolve({ token: "tok-good" }),
    });
    await vi.waitFor(() => expect(release).toBeDefined());
    try {
      await vi.waitFor(
        () => {
          expect(taxYearFor).toHaveBeenCalled();
          expect(listVehicles).toHaveBeenCalled();
          expect(loadCaseProposals).toHaveBeenCalled();
        },
        { timeout: 1000, interval: 10 },
      );
    } finally {
      release?.(state.artefacts);
      await loading;
    }
  });

  it("passes saved added costs and this year's van method into the shared review", async () => {
    listVehicles.mockResolvedValueOnce([
      { id: "veh-1", label: "Van", kind: "van" },
    ]);
    state.answers = [
      {
        questionId: "motor_method:veh-1",
        kind: "motor_method",
        vehicleId: "veh-1",
        method: "actuals",
      },
      {
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items: [
          {
            id: "1d597f62-2b73-4a1a-b441-0509a376c21c",
            label: "Insurance",
            group: "professional_fees",
            category: "professional_fees",
            month: "2025-09",
            workPence: 12000,
          },
        ],
      },
    ];
    await renderPage();
    const review = screen.getByTestId("expense-form");
    expect(review.dataset.manualTotal).toBe("12000");
    expect(review.dataset.vanEligible).toBe("true");
    expect(Number(review.dataset.runnerCount)).toBeGreaterThan(0);
    expect(Number(review.dataset.runnerCount)).toBe(
      screen
        .queryByTestId("runner")
        ?.getAttribute("data-kinds")
        ?.split(",")
        .filter(Boolean).length ?? 0,
    );
    expect(Number(review.dataset.requiredCount)).toBeGreaterThanOrEqual(
      Number(review.dataset.runnerCount),
    );
    expect(screen.queryByText(/Harwood Construction Ltd/)).toBeNull();
  });

  it("shows only the CIS review card open when checked figures are ready", async () => {
    getCisReviewDraft.mockResolvedValue({
      status: "ready",
      grossPence: 4_200_000,
      deductedPence: 840_000,
      materialsPence: 0,
      reconciledFiles: 2,
      failedFiles: 0,
      confirmed: true,
    });
    await renderPage();
    expect(
      screen.queryByRole("heading", { name: "Income on CIS statements" }),
    ).toBeNull();
    expect(screen.queryByText("£33,600.00")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Toggle Check your CIS figures" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", {
          name: "Toggle A few more things about your return",
        })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.getByTestId("runner")).toBeTruthy();
    expect(screen.getByTestId("expense-form").dataset.presentation).toBe(
      "review",
    );
  });

  it("lets the CIS review card own turnover and materials while statements are being checked", async () => {
    state.cisStatus = "waiting";
    await renderPage();
    expect(screen.getByTestId("expense-form").dataset.blockedReason).toContain(
      "CIS figures are still being checked",
    );
    expect(
      Number(screen.getByTestId("expense-form").dataset.externalCount),
    ).toBe(2);
    expect(screen.getByTestId("runner").dataset.kinds).not.toMatch(
      /turnover_declared|cis_materials_declared/,
    );
  });

  it("keeps those manual questions hidden when checked CIS figures are ready for confirmation", async () => {
    state.cisStatus = "ready";
    await renderPage();
    expect(screen.getByTestId("expense-form").dataset.blockedReason).toContain(
      "Check and confirm your CIS figures",
    );
    expect(screen.getByTestId("runner").dataset.kinds).not.toMatch(
      /turnover_declared|cis_materials_declared/,
    );
  });

  it("keeps manual turnover and materials questions when there are no CIS statements", async () => {
    await renderPage();
    expect(screen.getByTestId("runner").dataset.kinds).toMatch(
      /turnover_declared/,
    );
    expect(screen.getByTestId("runner").dataset.kinds).toMatch(
      /cis_materials_declared/,
    );
  });

  it("shows high-confidence merchants in the same review page", async () => {
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [
        asProposal({
          group: {
            merchantKey: "screwfix",
            exampleDescription: "SCREWFIX",
            lines: [
              {
                date: "2026-01-01",
                description: "SCREWFIX",
                moneyOutPence: 12_500,
              },
            ],
            totalPence: 12_500,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "high",
            reason: "Builders' merchant.",
          },
        }),
      ],
      missingMerchantKeys: [],
      blockedFamilies: [],
      batchId: "batch-1",
      fileNames: ["march.pdf"],

      sourceBatches: [{ batchId: "batch-1", fileNames: ["march.pdf"] }],

      fileFamilies: ["bank"],
      coverageFiles: [],

      fileCount: 1,
      uploadedAt: "2026-09-01T10:00:00.000Z",
    });

    await renderPage();

    expect(screen.getByTestId("expense-form").dataset.presentation).toBe(
      "review",
    );
  });

  it("shows lower-confidence merchants in the same review page", async () => {
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [
        asProposal({
          group: {
            merchantKey: "local-shop",
            exampleDescription: "LOCAL SHOP",
            lines: [
              {
                date: "2026-01-01",
                description: "LOCAL SHOP",
                moneyOutPence: 12_500,
              },
            ],
            totalPence: 12_500,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "medium",
            reason: "Likely work materials.",
          },
        }),
      ],
      missingMerchantKeys: [],
      blockedFamilies: [],
      batchId: "batch-1",
      fileNames: ["march.pdf"],

      sourceBatches: [{ batchId: "batch-1", fileNames: ["march.pdf"] }],

      fileFamilies: ["bank"],
      coverageFiles: [],

      fileCount: 1,
      uploadedAt: "2026-09-01T10:00:00.000Z",
    });

    await renderPage();

    expect(
      screen.getByTestId("expense-form").getAttribute("data-presentation"),
    ).toBe("review");
    expect(screen.getByTestId("runner")).toBeTruthy();
  });

  it("hands the active interview the TOKEN ownership proof, never a session one", async () => {
    // ⛔ The whole point. A session proof here would be unusable (there is no
    // session) and a lead id would be a caller-assertable claim.
    await renderPage();

    expect(screen.getByTestId("runner").getAttribute("data-kind")).toBe(
      "token",
    );
  });

  it("asks the vehicle question too — everything is doable with the token", async () => {
    // Gabriel, 10 Sep 2026: "I want everything doable with the token." The
    // motor questions are often the largest deduction this product produces,
    // and `vehicle_roster` is the gate to all of them. Safe because the answer
    // is written against the LEAD.
    await renderPage();

    expect(screen.getByTestId("expense-form").dataset.kind).toBe("token");
    expect(screen.getByTestId("expense-form").dataset.vanDecided).toBe("false");

    const kinds =
      screen.getByTestId("runner").getAttribute("data-kinds")?.split(",") ?? [];
    expect(kinds).toContain("vehicle_roster");
    // The other unconditional case-level questions ride the same surface.
    expect(kinds).toContain("turnover_declared");
    expect(kinds).toContain("cis_materials_declared");
  });

  it("reads the per-person artefacts under the LEAD owner", async () => {
    // ⛔ A token proves the case, never the person. Reading (and therefore
    // writing) under a profile would put one subbie's vehicles and a PERMANENT
    // method lock on a stranger's record whenever an email was mistyped at
    // capture.
    await renderPage();

    expect(listVehicles).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-from-token",
    });
    expect(listMethodLocks).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-from-token",
    });
  });

  it("withholds the statement opener — a forwarded link must not open a bank statement", async () => {
    // The opener mints a signed URL through a SESSION-gated route. Handing a
    // whole statement to anyone holding the link is a materially bigger
    // disclosure than the merchant names the cards already show.
    await renderPage();

    expect(screen.getByTestId("opener").getAttribute("data-batch")).toBe(
      "none",
    );
  });

  it("404s an unknown token rather than revealing anything", async () => {
    state.leadId = null;

    await expect(renderPage("tok-bogus")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("shows the retry state when the token read throws", async () => {
    findLeadForUnexpiredToken.mockRejectedValueOnce(
      new Error("temporary token lookup failure"),
    );

    await renderPage();

    expect(screen.getByText(/can't load your questions/i)).toBeTruthy();
  });

  it("404s when the taxonomy sign-off is withdrawn", async () => {
    // Spec §12: the flow refuses outright. Every question here is phrased in
    // Aaron's nine categories, so asking at all while the taxonomy is unsigned
    // would collect regulated assertions we could not stand behind.
    state.taxonomySignedOff = false;

    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("never resolves the lead when the taxonomy gate is shut", async () => {
    state.taxonomySignedOff = false;

    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
  });

  it("refuses rather than guessing when the lead has no tax year", async () => {
    // A guess would stamp the wrong year onto every answer and onto a
    // PERMANENT method lock, invisibly — the same refusal the answers route
    // makes, so the page cannot offer a question the route would reject.
    state.taxYear = null;

    await renderPage();

    expect(screen.queryByTestId("expense-form")).toBeNull();
    expect(screen.getByText(/can't load your questions/i)).toBeTruthy();
  });

  it("refuses the whole page when the answer scopes cannot be read", async () => {
    // `null` is "we could not read what these answers were about", NOT "they
    // have no scope". Treating it as the latter applies every stored answer as
    // still current and silently re-opens the claim-widening defect.
    state.scopes = null;

    await renderPage();

    expect(screen.queryByTestId("expense-form")).toBeNull();
    expect(screen.getByText(/can't load your questions/i)).toBeTruthy();
  });

  it("offers no ending while questions are still outstanding", async () => {
    // The hand-over panel appears only once there is genuinely nothing left to
    // answer; offering it earlier would send subbies onward mid-form.
    await renderPage();

    expect(screen.queryByTestId("next-steps")).toBeNull();
  });

  /**
   * THE ENDING, WHICH IS DIFFERENT IN THE TWO WORLDS.
   *
   * With the stepped journey on, `/upload/<token>/return` exists and is where
   * the price, the card and the authorisation live, so the ending is a Next to
   * it. With it off, that route does not exist at all and the sign-in panel is
   * genuinely the only door onward — shipping the Next in that world would be a
   * button to a 404.
   */
  describe("the ending", () => {
    /**
     * Every unconditional question answered, so `buildQuestions` comes back
     * empty and the page reaches its ending at all.
     *
     * `use_of_home_hours: 10` is below the 25-hour simplified-expenses floor,
     * which is what keeps the conditional `use_of_home_months` question from
     * being generated and leaving the form outstanding.
     */
    const EVERYTHING_ANSWERED: unknown[] = [
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
    ];

    it("offers footer confirmation alongside the Form destination", async () => {
      state.stepped = true;
      state.paperPost = true;
      state.answers = EVERYTHING_ANSWERED;

      await renderPage();

      expect(
        screen.getByRole("button", { name: "Confirm answers" }),
      ).toBeTruthy();
      expect(
        screen.queryByRole("link", { name: /view ai review/i }),
      ).toBeNull();
      expect(screen.getByTestId("expense-form").dataset.nextStep).toBe(
        "/upload/tok-good/return",
      );
      // One door onward, never two: the sign-in panel offered the dashboard as
      // the only route to a price, and there is now a nearer one.
      expect(screen.queryByTestId("next-steps")).toBeNull();
    });

    it("does not offer Form while CIS figures still need confirmation", async () => {
      state.stepped = true;
      state.paperPost = true;
      state.answers = EVERYTHING_ANSWERED;
      state.cisStatus = "ready";
      state.cisConfirmed = false;
      await renderPage();
      expect(screen.queryByRole("link", { name: /next/i })).toBeNull();
    });

    it("keeps the full expense review available after every question is answered", async () => {
      state.stepped = true;
      state.paperPost = true;
      state.answers = EVERYTHING_ANSWERED;

      await renderPage();

      expect(screen.getByTestId("expense-form").dataset.presentation).toBe(
        "review",
      );
    });

    it("replaces the return link with a correction when an added van item is ineligible", async () => {
      state.stepped = true;
      state.paperPost = true;
      state.answers = [
        ...EVERYTHING_ANSWERED,
        {
          questionId: "additional_expenses",
          kind: "additional_expenses",
          items: [
            {
              id: "1d597f62-2b73-4a1a-b441-0509a376c21c",
              label: "Van repair",
              group: "van",
              category: "motor_and_fuel",
              month: "2025-09",
              workPence: 12000,
            },
          ],
        },
      ];
      await renderPage();
      expect(
        screen.getByText(/Your added Van costs no longer match/),
      ).toBeTruthy();
      expect(
        screen
          .getByRole("link", { name: /correct added van costs/i })
          .getAttribute("href"),
      ).toBe("#manual-costs");
      expect(
        screen.queryByRole("link", { name: /Next: your return/ }),
      ).toBeNull();
    });

    it("keeps the sign-in panel, and offers NO return link, while the stepped journey is off", async () => {
      // `/upload/<token>/return` 404s in this world (the page's own flag gate),
      // so a Next to it would be a control that goes nowhere.
      state.stepped = false;
      state.paperPost = true;
      state.answers = EVERYTHING_ANSWERED;

      await renderPage();

      expect(screen.getByTestId("next-steps")).toBeTruthy();
      expect(screen.queryByRole("link", { name: /next/i })).toBeNull();
    });

    it("offers NO return link while the PAPER-POST flow is closed, even with the stepped journey on", async () => {
      // ⛔ THE DEFECT THIS EXISTS FOR (16 Sep 2026). The Next used to be gated on
      // `TOKEN_JOURNEY_STEPPED` ALONE, but `/upload/<token>/return` needs
      // `PAPER_POST_FLOW_ENABLED` too — and that flag is default-closed. So a
      // subbie who had answered everything was sent from their ONLY link to a
      // hard 404, with the sign-in panel suppressed as well because the stepped
      // branch had already been taken. Both halves are asserted: no Next, AND
      // the panel is back, so they are not left with nothing at all.
      state.stepped = true;
      state.paperPost = false;
      state.answers = EVERYTHING_ANSWERED;

      await renderPage();

      expect(screen.queryByRole("link", { name: /next/i })).toBeNull();
      expect(screen.getByTestId("next-steps")).toBeTruthy();
    });

    it("names the step rather than promising the return, because the destination may still be processing", async () => {
      // ⛔ THE COPY IS THE REQUIREMENT, so the words are asserted and not merely
      // that a control exists. `loadCaseFigure` has outcomes this page cannot
      // see: `awaiting_processing` is reachable whenever a batch is
      // uncategorised or nothing reconciled, and this page proceeds with
      // `proposals = []` and takes the all-answered branch anyway. The subbie
      // then presses Next and reads "We're still reading your statements" — so
      // "Next you'll see the return we've prepared for you" was a promise the
      // destination could not keep, and for a batch whose parses all failed it
      // never keeps it.
      state.stepped = true;
      state.paperPost = true;
      state.answers = EVERYTHING_ANSWERED;

      await renderPage();

      // The promise must be gone...
      expect(screen.queryByText(/return we've prepared for you/i)).toBeNull();
      expect(screen.queryByText(/next you'll see/i)).toBeNull();
      // ...and what replaces it must name the step rather than assert it is ready.
      expect(
        screen.getByRole("button", { name: "Confirm answers" }),
      ).toBeTruthy();
    });
  });

  it("records a questions station visit for the resolved lead", async () => {
    await renderPage();

    expect(recordStationVisit).toHaveBeenCalledWith(
      "lead-from-token",
      "questions",
    );
  });

  it("records nothing when the token resolves no lead", async () => {
    state.leadId = null;

    await expect(renderPage("tok-bogus")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(recordStationVisit).not.toHaveBeenCalled();
  });

  /**
   * Task 5 of the 2026-09-15 "partial categorisation" plan: the token door's
   * own confirmation surface must carry the same disclosure the dashboard
   * door does, pointing back at this journey's OWN re-upload page.
   */
  it("tells the subbie a document family was blocked, linking back to the token's own bank-statement door", async () => {
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [],
      missingMerchantKeys: [],
      blockedFamilies: [{ source: "credit_card", reason: "unreadable" }],
      batchId: "batch-1",
      fileNames: ["march.pdf"],

      sourceBatches: [{ batchId: "batch-1", fileNames: ["march.pdf"] }],

      fileFamilies: ["bank"],
      coverageFiles: [],

      fileCount: 6,
      uploadedAt: "2026-09-01T10:00:00.000Z",
    });

    await renderPage();

    expect(
      screen.getByText(/some of your documents could not be used/i),
    ).toBeTruthy();
    const link = screen.getByRole("link", { name: /send them to us again/i });
    expect(link.getAttribute("href")).toBe("/upload/tok-good#bank-statements");
  });

  it("renders exactly one blocked-documents notice", async () => {
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [],
      missingMerchantKeys: [],
      blockedFamilies: [{ source: "credit_card", reason: "unreadable" }],
      batchId: "batch-1",
      fileNames: ["march.pdf"],

      sourceBatches: [{ batchId: "batch-1", fileNames: ["march.pdf"] }],

      fileFamilies: ["bank"],
      coverageFiles: [],

      fileCount: 6,
      uploadedAt: "2026-09-01T10:00:00.000Z",
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        progress: {
          files: [{ name: "march.pdf", state: "read", family: "bank" }],
          read: 1,
          total: 1,
          spendLines: 3,
          merchants: 2,
          categorised: "done",
          restarted: false,
          blockedFamilies: [{ source: "bank", reason: "broken" }],
        },
      }),
    } as Response);

    await renderPage();

    expect(
      screen.getAllByText(/some of your documents could not be used/i),
    ).toHaveLength(1);
  });

  it("renders no blocked-documents notice when nothing was blocked", async () => {
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [],
      missingMerchantKeys: [],
      blockedFamilies: [],
      batchId: "batch-1",
      fileNames: ["march.pdf"],

      sourceBatches: [{ batchId: "batch-1", fileNames: ["march.pdf"] }],

      fileFamilies: ["bank"],
      coverageFiles: [],

      fileCount: 6,
      uploadedAt: "2026-09-01T10:00:00.000Z",
    });

    await renderPage();

    expect(
      screen.queryByText(/some of your documents could not be used/i),
    ).toBeNull();
  });

  /**
   * Task 7, 15 Sep 2026: *"I should not be able to add documents at this
   * stage. Right now, it has the same upload form as the Bank documents
   * step."* (Gabriel, staging.) `StatementUploadForm` is not even imported
   * by this page, so the file-input check is the assertion that actually
   * matters — a page that merely lacked the mocked form component could
   * still smuggle in a raw `<input type="file">`. The shared support dialog
   * may attach documents to an enquiry, separately from statement intake.
   */
  it("keeps file uploads inside the support dialog rather than the Questions step", async () => {
    await renderPage();

    const inputs = document.querySelectorAll('input[type="file"]');
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs)
      expect(input.closest('[data-slot="dialog-content"]')).not.toBeNull();
  });

  it("omits statement coverage and the checked-statements card from Questions", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        progress: {
          // `statementCoverage` only produces a card for a file with a
          // proven period (`state: "read"` plus both period dates) — a file
          // with neither leaves `coverage` null regardless of `taxYear`, so
          // both are needed here to exercise the path this test is about.
          files: [
            {
              name: "march.pdf",
              state: "read",
              family: "bank",
              periodStart: "2025-05-01",
              periodEnd: "2025-05-31",
            },
          ],
          read: 1,
          total: 1,
          spendLines: 3,
          merchants: 2,
          categorised: "done",
          restarted: false,
        },
      }),
    } as Response);

    await renderPage();

    expect(
      screen.queryByRole("region", { name: "Statement coverage for 2025/26" }),
    ).toBeNull();
    expect(screen.queryByText("Statements we’ve read and checked")).toBeNull();
    expect(screen.queryByText("Bank statements (1)")).toBeNull();
  });

  /**
   * Task 8 navigation rule, on this page's own station (`questions`) — the
   * LAST built station, so this is the one page the guard can actually send a
   * subbie AWAY FROM (a request for `questions` while the position has not
   * reached it yet), never one it redirects INTO wrongly: the target is
   * always the real position, never a hardcoded later station.
   */
  describe("the step-ahead/step-behind navigation guard", () => {
    it("blocks questions during AI review before van setup is answered", async () => {
      state.stepped = true;
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 0,
        answerCount: 0,
        declarationCount: 0,
      };
      await expect(renderPage()).rejects.toThrow(
        "NEXT_REDIRECT:/upload/tok-good/documents#ai-review",
      );
      expect(recordStationVisit).not.toHaveBeenCalled();
    });

    it("redirects to documents when no statement batch exists", async () => {
      state.stepped = true;
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 0,
        proposalCount: 0,
        answerCount: 0,
        declarationCount: 0,
      };
      await expect(renderPage()).rejects.toThrow(
        "NEXT_REDIRECT:/upload/tok-good/documents",
      );
    });

    /**
     * FIX 2, 15 Sep 2026. `recordStationVisit` moved BELOW the redirect check
     * in page.tsx: `redirect()` throws, so recording first (as this page used
     * to) still wrote a `questions` visit for a request the guard bounced
     * away — inflating the drop-off metric this call exists to produce, in
     * the direction that looks like success. Mutation-checked: reverting the
     * call to above the redirect in page.tsx makes this test fail.
     */
    it("records no questions station visit when the guard redirects the request away", async () => {
      state.stepped = true;
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 0,
        proposalCount: 0,
        answerCount: 0,
        declarationCount: 0,
      };
      await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");
      expect(recordStationVisit).not.toHaveBeenCalled();
    });

    it("serves the questions step when the position has already moved past it", async () => {
      state.stepped = true;
      // A recorded declaration puts the position at `form`, past `questions` —
      // going back to check an earlier answer is legitimate.
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 1,
        aiReviewComplete: true,
        answerCount: 1,
        declarationCount: 1,
      };
      await renderPage();
      expect(redirectMock).not.toHaveBeenCalled();
      expect(screen.getByTestId("runner")).toBeTruthy();
    });

    it("blocks unfinished review even with the stepped journey off", async () => {
      state.stepped = false;
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 0,
        answerCount: 0,
        declarationCount: 0,
      };
      await expect(renderPage()).rejects.toThrow(
        "NEXT_REDIRECT:/upload/tok-good",
      );
    });
  });
});

vi.mock("@/components/upload/QuestionsReviewGate", () => ({
  QuestionsReviewGate: ({ children }: { children: React.ReactNode }) =>
    children,
}));
it.each(["pending", "unreadable"])(
  "refuses direct Questions requests with %s review state even after earlier answers",
  async (mode) => {
    state.stepped = true;
    state.artefacts =
      mode === "unreadable"
        ? null
        : {
            aiReviewComplete: false,
            cisDocumentsReceived: true,
            statementBatchCount: 2,
            proposalCount: 20,
            answerCount: 30,
            declarationCount: 1,
          };
    await expect(renderPage()).rejects.toThrow(
      "NEXT_REDIRECT:/upload/tok-good/documents#ai-review",
    );
    expect(recordStationVisit).not.toHaveBeenCalled();
  },
);

const paymentState = vi.hoisted(() => ({ paid: false }));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: async () =>
      paymentState.paid ? { id: "paid" } : null,
  }),
}));
afterEach(() => {
  paymentState.paid = false;
});
it.each([undefined, "draft-a"])(
  "redirects a paid private Questions URL to the completed form, including selector %s",
  async (revision) => {
    paymentState.paid = true;
    await expect(
      TokenQuestionsPage({
        params: Promise.resolve({ token: "tok-good" }),
        searchParams: Promise.resolve({ revision }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT:/upload/tok-good/return");
  },
);

const accountState = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return accountState.enabled;
  },
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerSession: async () => ({
    id: "profile-1",
    email: "verified@example.com",
  }),
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => [
    { leadId: "lead-from-token", taxYear: "2025/26", taxRegion: "rest_of_uk" },
  ],
}));

import AccountQuestionsPage from "@/app/dashboard/questions/page";

async function renderAccount() {
  return render(
    await AccountQuestionsPage({
      searchParams: Promise.resolve({ case: "lead-from-token" }),
    }),
  );
}
describe("account and private-link Questions parity", () => {
  it("runs the same interview using profile-owned vehicles and a session proof", async () => {
    await renderAccount();
    expect(screen.getByTestId("expense-form").getAttribute("data-kind")).toBe(
      "session",
    );
    expect(screen.getByTestId("runner").getAttribute("data-kind")).toBe(
      "session",
    );
    expect(listVehicles).toHaveBeenCalledWith({
      kind: "profile",
      profileId: "profile-1",
    });
    expect(listMethodLocks).toHaveBeenCalledWith({
      kind: "profile",
      profileId: "profile-1",
    });
    expect(screen.getByTestId("expense-form").getAttribute("data-token")).toBe(
      "",
    );
  });
  it("gives both flows the same question kinds from identical case facts", async () => {
    await renderPage();
    const tokenKinds = screen.getByTestId("runner").getAttribute("data-kinds");
    cleanup();
    await renderAccount();
    expect(screen.getByTestId("runner").getAttribute("data-kinds")).toBe(
      tokenKinds,
    );
  });
  it("returns both flows to Documents when a later upload is still processing", async () => {
    if (state.artefacts) state.artefacts.aiReviewComplete = false;
    await expect(renderAccount()).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard/documents?case=lead-from-token#ai-review",
    );
    expect(recordStationVisit).not.toHaveBeenCalled();
  });
  it("uses CIS confirmation to own turnover and materials on the account path too", async () => {
    state.cisStatus = "ready";
    await renderAccount();
    const kinds = screen.getByTestId("runner").getAttribute("data-kinds");
    expect(kinds).not.toContain("turnover_declared");
    expect(kinds).not.toContain("cis_materials_declared");
    expect(
      screen.getByTestId("expense-form").getAttribute("data-blocked-reason"),
    ).toBe("Check and confirm your CIS figures above.");
  });
  it("refuses unreadable scopes in either flow", async () => {
    state.scopes = null;
    await renderAccount();
    expect(screen.getByText(/can't load your questions/i)).toBeTruthy();
    expect(screen.queryByTestId("expense-form")).toBeNull();
  });
});

const adoption = vi.hoisted(() => ({
  ok: true,
  promote: vi.fn(async () => true),
  authorization: null as unknown,
}));
vi.mock("@/lib/live-questions/promote", () => ({
  promoteLeadArtefacts: adoption.promote,
}));
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    latestForLead: async () => adoption.authorization,
  }),
}));
afterEach(() => {
  adoption.authorization = null;
  adoption.promote.mockReset().mockResolvedValue(true);
});
it("promotes the verified case before reading profile-owned vehicles", async () => {
  adoption.promote.mockClear();
  listVehicles.mockClear();
  await renderAccount();
  expect(adoption.promote).toHaveBeenCalledWith("lead-from-token", "profile-1");
  expect(adoption.promote.mock.invocationCallOrder[0]).toBeLessThan(
    listVehicles.mock.invocationCallOrder[0],
  );
});
it("does not substitute an empty roster if verified adoption fails", async () => {
  adoption.promote.mockResolvedValue(false);
  listVehicles.mockClear();
  await renderAccount();
  expect(screen.getByText(/can't load your questions/i)).toBeTruthy();
  expect(listVehicles).not.toHaveBeenCalled();
});
it.each(["session", "token"] as const)(
  "sends an authorised unpaid %s case to its frozen Form before offering edits",
  async (kind) => {
    adoption.authorization = { id: "authorised" };
    state.stepped = true;
    await expect(
      kind === "session" ? renderAccount() : renderPage(),
    ).rejects.toThrow(
      kind === "session"
        ? "NEXT_REDIRECT:/dashboard/return?case=lead-from-token"
        : "NEXT_REDIRECT:/upload/tok-good/return",
    );
    expect(listVehicles).not.toHaveBeenCalled();
  },
);

it("offers account continuation for a frozen unpaid token while the token close is disabled", async () => {
  state.stepped = false;
  accountState.enabled = true;
  adoption.authorization = { id: "authorised" };
  await renderPage();
  expect(screen.getByTestId("next-steps")).toBeTruthy();
  expect(screen.queryByTestId("expense-form")).toBeNull();
  expect(listVehicles).not.toHaveBeenCalled();
});
