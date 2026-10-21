import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FILING_DRAFT_KEYS } from "@/lib/filing/filing-draft-values";

// The route's behaviour hinges on the PAPER_POST_FLOW_ENABLED gate, so we mock the config
// module to drive both states. A getter over hoisted state means the route (which reads the
// live import binding at call time) sees whatever `state.flag` is for the current test — no
// module re-import needed. Everything else (the generator, the UTR/NI validators) is real, so
// this exercises the route's own gating + validation, not the already-tested generator.
async function storedPdfFixture() {
  const { PDF } = await import("@libpdf/core");
  const { readFileSync } = await import("node:fs");
  const doc = await PDF.load(
    new Uint8Array(readFileSync("public/hmrc/SA103S-2026.pdf")),
  );
  doc
    .addPage({ size: "a4", insertAt: 0 })
    .drawText("Obsolete posting instructions");
  return new Uint8Array(await doc.save());
}
async function deliveredPdf(bytes: Uint8Array) {
  const { onlineFilingPdf } = await import("@/lib/filing/online-filing-pdf");
  return onlineFilingPdf(bytes, "2025/26");
}
const state = vi.hoisted(() => ({ flag: false }));
vi.mock("@/config/paper-post", () => ({
  get PAPER_POST_FLOW_ENABLED() {
    return state.flag;
  },
}));

/**
 * `TOKEN_JOURNEY_STEPPED`, which gates the TOKEN branch and nothing else.
 * Defaults TRUE so every pre-existing token test here keeps testing what it was
 * written to test; the gate's own tests turn it off by name. It is a SECOND flag
 * on top of `state.flag`: the paper-post gate above is shared with the dashboard
 * and the anonymous mode, and is true in production.
 */
const journeyState = vi.hoisted(() => ({ stepped: true }));
vi.mock("@/config/token-journey", () => ({
  get TOKEN_JOURNEY_STEPPED() {
    return journeyState.stepped;
  },
}));

// The real loader reads the templates through the Cloudflare ASSETS binding, which doesn't
// exist under Vitest — which is why the `?format=pdf` branch had no coverage at all. Serve the
// REAL committed templates off disk instead, so the customer's actual path is exercised.
vi.mock("@/lib/filing/load-templates", () => ({
  loadFilingTemplates: async () => {
    const { readFileSync } = await import("node:fs");
    const read = (name: string) =>
      new Uint8Array(
        readFileSync(new URL(`../../../public/hmrc/${name}`, import.meta.url)),
      );
    return { sa100: read("SA100-2026.pdf"), sa103s: read("SA103S-2026.pdf") };
  },
}));

// The authorised-case path — session, case ownership and the stored snapshot.
// Mocked as three thin seams rather than a fake Supabase, because what is under
// test is the route's SUBSTITUTION and its refusals, not how a row is fetched.
const authState = vi.hoisted(() => ({
  email: null as string | null,
  caseIds: [] as string[],
  authorised: null as {
    taxYear: string;
    taxRegion: string;
    box9: number;
    box10: number;
    box20: number;
    box38: number;
    box25: number | null;
    box24_1?: number | null;
    calculationBreakdown?: import("@/lib/filing/calculation-breakdown").CalculationBreakdown;
    taxDuePence?: number;
    overpaidPence?: number;
  } | null,
  /**
   * Which lead the snapshot above belongs to. Null means "any", which is what
   * every pre-existing test wants; a test that sets it proves the route read
   * the lead it RESOLVED rather than one the body carried.
   */
  authorizedForLeadId: null as string | null,
  preparedArtifactId: null as string | null,
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    authState.email
      ? { status: "ok", profile: { id: "profile_1", email: authState.email } }
      : { status: "signed-out" },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () =>
    authState.caseIds.map((leadId) => ({
      leadId,
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
    })),
}));
const preflightEffects = vi.hoisted(() => ({
  saveAuthorization: vi.fn(),
  chargeFilingFee: vi.fn(),
}));
vi.mock("@/lib/billing/charge", () => ({
  chargeFilingFee: preflightEffects.chargeFilingFee,
}));
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    saveAuthorization: preflightEffects.saveAuthorization,
    saveAuthorizationRecord: preflightEffects.saveAuthorization,
    authorizationStatus: async () =>
      authState.authorised ? "present" : "absent",
    latestPreparedArtifactId: async () => authState.preparedArtifactId,
    latestForLead: async (leadId: string) =>
      // Keyed, so a test can prove the TOKEN branch read the lead the token
      // resolved to rather than a lead id the body happened to carry.
      authState.authorizedForLeadId === null ||
      authState.authorizedForLeadId === leadId
        ? authState.authorised
        : null,
  }),
}));
const artifactStore = vi.hoisted(() => ({
  stage: vi.fn(async () => "artifact-1"),
  markReady: vi.fn(async () => true),
  latestReady: vi.fn(async () => null),
  readyById: vi.fn(
    async (): Promise<{
      id: string;
      leadId: string;
      bytes: Uint8Array;
    } | null> => null,
  ),
}));
vi.mock("@/lib/filing/prepared-artifact-store", () => ({
  getPreparedArtifactStore: () => artifactStore,
}));
const rendering = vi.hoisted(() => ({
  selected: "legacy-v1" as "legacy-v1" | "gotenberg-v1",
  lookup: vi.fn(
    async (
      _artifactId: string,
      _leadId: string,
      _figureDigest: string,
    ): Promise<import("@/lib/pdf-rendering/profiles").ProfileLookup> => ({
      kind: "legacy",
      reason: "absent",
    }),
  ),
  render: vi.fn(),
}));
vi.mock("@/config/pdf-rendering", () => ({
  newPreparationProfile: () => rendering.selected,
}));
vi.mock("@/lib/pdf-rendering/profile-store", () => ({
  getRenderingProfileStore: () => ({ lookup: rendering.lookup }),
}));
vi.mock("@/lib/pdf-rendering/render-pack", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/pdf-rendering/render-pack")>();
  return {
    renderPreparedPack: async (
      input: Parameters<typeof actual.renderPreparedPack>[0],
    ) => {
      await rendering.render(input);
      return input.profile === "legacy-v1"
        ? actual.renderPreparedPack(input)
        : await storedPdfFixture();
    },
  };
});
beforeEach(() => {
  rendering.selected = "legacy-v1";
  rendering.lookup
    .mockReset()
    .mockResolvedValue({ kind: "legacy", reason: "absent" });
  rendering.render.mockReset();
});
const markReviewed = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/filing/filing-draft-store", () => ({
  getFilingDraftStore: () => ({ markReviewed }),
}));
const entitlementState = vi.hoisted(() => ({ kind: "ready" }));
vi.mock("@/lib/billing/return-entitlement", () => ({
  returnEntitlement: async () => entitlementState,
}));
const liveFigure = vi.hoisted(() =>
  vi.fn(async () => ({
    kind: "figure",
    taxYear: "2025/26",
    figure: {
      kind: "ready",
      region: "rest_of_uk",
      result: {
        boxes: {
          box9: 31_000,
          box10: 750,
          box20: 7_250,
          box38: 6_200,
          box25: null,
          box24_1: null,
          box21: 24500,
          box28: 24500,
          box31: 24500,
        },
        expenses: {
          withheld: [],
          confirmedClaimsPence: 725000,
          manualCostsPence: 0,
          manualCosts: [],
          missingVehiclePence: 0,
          mileagePence: 0,
          totalPence: 725000,
        },
        taxDuePence: 310180,
        overpaidPence: 309820,
        capitalAllowances: [],
      },
      applied: {
        confirmed: [],
        excluded: [],
        outstanding: [],
        removedVehicleMiles: [],
      },
      flags: [],
    },
    scopedAnswers: [],
  })),
);
vi.mock("@/lib/recompute/load-case-figure", () => ({
  loadCaseFigure: liveFigure,
}));

/**
 * The token door's own seam.
 *
 * ⚠️ The real `findLeadForUnexpiredToken` collapses unknown, expired and revoked
 * into ONE null. The map here models a store that knows the difference and still
 * refuses to say, which is what the non-enumeration test relies on.
 */
const tokenState = vi.hoisted(() => ({
  leads: new Map<string, string>(),
}));
const receiptState = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("@/lib/billing/payment-receipt-store", () => ({
  resolvePaymentReceiptPurchase: receiptState.resolve,
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: async (token: string) =>
      tokenState.leads.get(token) ?? null,
  }),
}));

import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import { SCOTTISH_RATES_SIGNED_OFF } from "@/config/tax-rates";
import { POST } from "./route";

/** All four statements confirmed for the current version — the happy-path declaration. */
function validDeclaration() {
  return {
    confirmations: Object.fromEntries(
      DECLARATION_STATEMENT_IDS.map((id) => [id, true]),
    ),
    declarationVersion: DECLARATION_VERSION,
  };
}

function post(body: unknown): Request {
  return new Request("http://localhost/api/prepared-return", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Default fixture answers: Self-employment Yes (the pack
 * encloses one SA103S) and every other question No. Overrides let a test flip one answer.
 */
function supplementaryPages(overrides: Record<string, unknown> = {}) {
  return {
    employment: false,
    selfEmployment: true,
    partnership: false,
    ukProperty: false,
    foreign: false,
    trusts: false,
    capitalGains: false,
    residence: false,
    additionalInformation: false,
    ...overrides,
  };
}

// A complete, valid payload — real (non-defaulted) figures + valid SA100 details. Note the
// tax year is in the calculator's "2025/26" notation, which the route normalises against the
// template year's "2025-26"; bank details are omitted, which is the supported default.
function validBody() {
  return {
    personal: {
      fullName: "Jordan Reyes",
      utr: "1234567890",
      nino: "AB123456C",
      dateOfBirth: "1985-03-07",
      // The HOME postcode is deliberately DIFFERENT from businessPostcode below.
      // SES 1 box 2 legitimately shows the BUSINESS postcode in the online handover,
      // so if the two matched, an assertion that the home postcode never reaches the
      // browser would trip on that legitimate box — or, worse, be quietly satisfied by
      // it and stop testing anything. Distinct values make the leak assertion real.
      address: {
        line1: "12 Example Row",
        town: "Newcastle",
        postcode: "NE2 2BB",
      },
      businessPostcode: "NE1 1AA",
      businessDescription: "Plumber",
      taxYear: "2025/26",
      // Income tax regime — required, and rejected rather than defaulted when
      // missing, because it selects the band table behind the SA110 figures.
      region: "rest_of_uk",
      // SA103S 5Q/6Q — both required. "No" to both is the whole-year case.
      trading: { startedInYear: false, ceasedInYear: false },
      // The nine TR2 answers — all required. Self-employment Yes with everything
      // else No is the ONLY set this flow can file; see supplementaryPages().
      supplementaryPages: supplementaryPages(),
    },
    figures: {
      turnover: 42_000,
      totalAllowableExpenses: 9_000,
      cisDeducted: 8_400,
    },
    declaration: validDeclaration(),
  };
}

/** The optional repayment block, all four values valid (leading zeros included). */
function validBank() {
  return {
    bankName: "Example Bank plc",
    accountHolder: "Jordan Reyes",
    sortCode: "00-44-55",
    accountNumber: "01234567",
  };
}

afterEach(() => {
  state.flag = false;
});

describe("POST /api/prepared-return — flag gate", () => {
  it("404s while PAPER_POST_FLOW_ENABLED is false (dark in production)", async () => {
    state.flag = false;
    const res = await POST(post(validBody()));
    expect(res.status).toBe(404);
  });
});

describe("POST /api/prepared-return — with the flow enabled", () => {
  it("returns print-ready HTML for a valid payload", async () => {
    state.flag = true;
    const res = await POST(post(validBody()));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; html?: string };
    expect(json.ok).toBe(true);
    expect(json.html).toContain("<!doctype html>");
    expect(json.html).toContain("Jordan Reyes");
    expect(json.html).toContain("Box 9");
  });

  it("ignores legacy identifiers and leaves them out of the prepared return", async () => {
    state.flag = true;
    const body = validBody();
    body.personal.utr = "12345";
    body.personal.nino = "AB123456C";
    const res = await POST(post(body));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.html).not.toContain("12345");
    expect(json.html).not.toContain("AB123456C");
  });

  it("rejects a negative figure with 400", async () => {
    state.flag = true;
    const body = validBody();
    body.figures.cisDeducted = -1;
    const res = await POST(post(body));
    expect(res.status).toBe(400);
  });

  it("returns only an { ok, html } envelope — no extra echo of the details", async () => {
    state.flag = true;
    const res = await POST(post(validBody()));
    const json = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(["html", "ok"]);
  });

  it("rejects a missing declaration with 400", async () => {
    state.flag = true;
    const body = validBody() as Record<string, unknown>;
    delete body.declaration;
    const res = await POST(post(body));
    expect(res.status).toBe(400);
  });

  it("rejects when any single statement is not confirmed (400, no return prepared)", async () => {
    state.flag = true;
    const body = validBody();
    // Un-tick exactly one statement — the gate is all-or-nothing (Aaron).
    body.declaration.confirmations[DECLARATION_STATEMENT_IDS[0]] = false;
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { ok: boolean; html?: string };
    expect(json.ok).toBe(false);
    expect(json.html).toBeUndefined();
  });

  it("rejects a stale declarationVersion with 400", async () => {
    state.flag = true;
    const body = validBody();
    body.declaration.declarationVersion = "1999-01-01";
    const res = await POST(post(body));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/prepared-return — fail-closed guards", () => {
  it("REFUSES a tax year we hold no form for, rather than printing this year's form", async () => {
    // We hold one year of templates and one signed-off box map. Preparing 2022/23 figures onto
    // the 2025-26 form would hand someone a wrong-year return believing it was right.
    state.flag = true;
    const body = validBody();
    body.personal.taxYear = "2022/23";
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    const json = (await res.json()) as { ok: boolean; error: string };
    expect(json.ok).toBe(false);
    expect(json.error).toContain("2025/26");
  });

  it("accepts either tax-year notation for the supported year", async () => {
    state.flag = true;
    const body = validBody();
    body.personal.taxYear = "2025-26"; // hyphenated form of the same year
    expect((await POST(post(body))).status).toBe(200);
  });

  it("REFUSES a region we hold no signed-off bands for, rather than printing rUK tax", async () => {
    // The sharpest version of the Scottish gate, and the reason it exists here as well
    // as in the calculator: without this check the route computes the SA110 income tax
    // off the rUK table (incomeTaxBandsFor degrades to it while the gate is shut), so
    // the figures reconcile against every other box, the PDF renders, and the subbie
    // SIGNS AND POSTS a return whose tax is simply wrong. A blocked download is
    // recoverable; that is not. Tracks the flag, like every other Scottish assertion.
    state.flag = true;
    const body = validBody();
    body.personal.region = "scotland";
    const res = await POST(post(body));

    if (SCOTTISH_RATES_SIGNED_OFF) {
      expect(res.status).toBe(200);
      return;
    }

    expect(res.status).toBe(400);
    const json = (await res.json()) as { ok: boolean; error: string };
    expect(json.ok).toBe(false);
    // Names the regions we DO serve, so the message is actionable rather than a bare
    // refusal — a subbie in Wales or NI can see at a glance that they qualify.
    expect(json.error).toContain("England, Wales and Northern Ireland");
  });

  it("still prepares a return for the supported region", async () => {
    // The majority path must be untouched by the guard above.
    state.flag = true;
    const body = validBody();
    body.personal.region = "rest_of_uk";
    expect((await POST(post(body))).status).toBe(200);
  });

  it("REFUSES a net loss instead of drawing a minus sign into a pound cell", async () => {
    // box 21 = box 9 − box 20 is unclamped, so expenses > turnover yields a negative profit.
    // A loss belongs in SA103S box 22, which this flow doesn't model.
    state.flag = true;
    const body = validBody();
    body.figures.totalAllowableExpenses = body.figures.turnover + 1;
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/loss/i);
  });

  it("allows expenses exactly equal to turnover (zero profit is not a loss)", async () => {
    state.flag = true;
    const body = validBody();
    body.figures.totalAllowableExpenses = body.figures.turnover;
    expect((await POST(post(body))).status).toBe(200);
  });

  it.each([
    ["missing", undefined],
    ["not a real calendar date", "2025-02-30"],
    ["the wrong format", "07/03/1985"],
    ["in the future", "2999-01-01"],
    ["implausibly old", "1850-01-01"],
  ])("rejects a date of birth that is %s", async (_label, value) => {
    state.flag = true;
    const body = validBody();
    const personal = body.personal as Record<string, unknown>;
    if (value === undefined) delete personal.dateOfBirth;
    else personal.dateOfBirth = value;
    expect((await POST(post(body))).status).toBe(400);
  });

  it("rejects a missing business description with 400", async () => {
    state.flag = true;
    const body = validBody();
    body.personal.businessDescription = "   ";
    expect((await POST(post(body))).status).toBe(400);
  });

  it("rejects a missing business postcode with 400", async () => {
    // SA103S box 2. The form prints the box and HMRC expects it, so a blank is an
    // incomplete return — Aaron asked for it as its own question on 5 Aug 2026.
    state.flag = true;
    const body = validBody();
    body.personal.businessPostcode = "   ";
    expect((await POST(post(body))).status).toBe(400);
  });

  it("accepts a business postcode that differs from the correspondence address", async () => {
    // The whole reason it is a separate question rather than a copy of
    // `address.postcode`: a subbie's business address need not be their home.
    state.flag = true;
    const body = validBody();
    body.personal.businessPostcode = "SW1A 1AA";
    expect((await POST(post(body))).status).toBe(200);
  });

  it("accepts a complete bank block, stripping the sort-code separators", async () => {
    state.flag = true;
    const res = await POST(
      post({
        ...validBody(),
        personal: { ...validBody().personal, bankDetails: validBank() },
      }),
    );
    expect(res.status).toBe(200);
  });

  it.each([["bankName"], ["accountHolder"], ["sortCode"], ["accountNumber"]])(
    "rejects a bank block missing %s — partial is worse than none",
    async (field) => {
      state.flag = true;
      const bank = validBank() as Record<string, string>;
      bank[field] = "";
      const res = await POST(
        post({
          ...validBody(),
          personal: { ...validBody().personal, bankDetails: bank },
        }),
      );
      expect(res.status).toBe(400);
    },
  );

  it.each([
    ["a 5-digit sort code", "sortCode", "12345"],
    ["a 7-digit account number", "accountNumber", "1234567"],
  ])("rejects %s", async (_label, field, value) => {
    state.flag = true;
    const bank = validBank() as Record<string, string>;
    bank[field] = value;
    const res = await POST(
      post({
        ...validBody(),
        personal: { ...validBody().personal, bankDetails: bank },
      }),
    );
    expect(res.status).toBe(400);
  });

  it("omitting bank details entirely is fine — the boxes just stay blank", async () => {
    state.flag = true;
    expect((await POST(post(validBody()))).status).toBe(200);
  });

  it("REFUSES a turnover at or above the short form's own £90,000 ceiling", async () => {
    // SA103S is the SHORT self-employment page ("turnover was below £90,000"), and box 9 only
    // has 5 pound cells. Above that the subbie needs SA103F, so preparing this would hand them
    // a convincingly filled-in WRONG FORM.
    state.flag = true;
    const body = validBody();
    body.figures.turnover = 90_000;
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/SA103F/);
  });

  it("accepts a turnover just below the ceiling", async () => {
    state.flag = true;
    const body = validBody();
    body.figures.turnover = 89_999;
    expect((await POST(post(body))).status).toBe(200);
  });
});

describe("POST /api/prepared-return — SA103S 5Q/6Q (the trading period)", () => {
  /** validBody with the trading block replaced (or removed when `trading` is undefined). */
  function withTrading(trading: unknown): Record<string, unknown> {
    const body = validBody();
    const personal = body.personal as Record<string, unknown>;
    if (trading === undefined) delete personal.trading;
    else personal.trading = trading;
    return body;
  }

  it.each([
    ["the whole block is missing", undefined],
    ["only 5Q is answered", { startedInYear: false }],
    ["only 6Q is answered", { ceasedInYear: false }],
    // The form says "you must put 'X' in one box" — a non-boolean is not an answer, and must
    // never be coerced into one (a truthy string would otherwise read as Yes).
    [
      "an answer is a string, not a boolean",
      { startedInYear: "no", ceasedInYear: "no" },
    ],
  ])("REFUSES a return where %s", async (_label, trading) => {
    state.flag = true;
    const res = await POST(post(withTrading(trading)));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(
      /both questions/i,
    );
  });

  it.each([
    ["no date at all", { startedInYear: true, ceasedInYear: false }],
    [
      "a date before the tax year",
      { startedInYear: true, startDate: "2025-04-05", ceasedInYear: false },
    ],
    [
      "a date after the tax year",
      { startedInYear: true, startDate: "2026-04-06", ceasedInYear: false },
    ],
    [
      "a date that isn't a real day",
      { startedInYear: true, startDate: "2026-02-30", ceasedInYear: false },
    ],
  ])("REFUSES a Yes to 5Q with %s", async (_label, trading) => {
    state.flag = true;
    const res = await POST(post(withTrading(trading)));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(
      /date your business started/i,
    );
  });

  it("REFUSES a Yes to 6Q with no final date of trading", async () => {
    state.flag = true;
    const res = await POST(
      post(withTrading({ startedInYear: false, ceasedInYear: true })),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(
      /final date of trading/i,
    );
  });

  it("REFUSES a cease date that falls before the start date", async () => {
    state.flag = true;
    const res = await POST(
      post(
        withTrading({
          startedInYear: true,
          startDate: "2025-09-01",
          ceasedInYear: true,
          ceaseDate: "2025-06-01",
        }),
      ),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(
      /before the date your business started/i,
    );
  });

  it("accepts a business that started and ceased inside the year, in that order", async () => {
    state.flag = true;
    const res = await POST(
      post(
        withTrading({
          startedInYear: true,
          startDate: "2025-06-01",
          ceasedInYear: true,
          ceaseDate: "2026-02-28",
        }),
      ),
    );
    expect(res.status).toBe(200);
  });

  it("ignores a stray date sent alongside a No, rather than rejecting it", async () => {
    // The date fields are revealed by a Yes in the UI; a subbie who types one then switches to
    // No leaves it in form state. It must never reach box 5 — dropping it is enough.
    state.flag = true;
    const res = await POST(
      post(
        withTrading({
          startedInYear: false,
          startDate: "2025-06-01",
          ceasedInYear: false,
        }),
      ),
    );
    expect(res.status).toBe(200);
  });
});

describe("POST /api/prepared-return — the nine TR2 questions", () => {
  /** The valid payload with one TR2 answer replaced. */
  const withAnswers = (overrides: Record<string, unknown>) => {
    const body = validBody();
    body.personal.supplementaryPages = supplementaryPages(overrides);
    return body;
  };

  it("prepares the return when only Self-employment is Yes", async () => {
    // The supported case, asserted first so the refusals below can't pass merely
    // because everything is being refused.
    state.flag = true;
    expect(
      (await POST(post(withAnswers({}))).then((r) => r.status)) === 200,
    ).toBe(true);
  });

  it.each([
    { employment: true },
    { partnership: true },
    { ukProperty: true },
    { foreign: true },
    { trusts: true },
    { capitalGains: true },
    { residence: true },
    { additionalInformation: true },
    { selfEmployment: false },
    { employment: true, ukProperty: true },
  ])("prepares answered TR2 combinations: %j", async (answers) => {
    state.flag = true;
    const res = await POST(post(withAnswers(answers)));
    expect(res.status).toBe(200);
    const { html } = await res.json();
    expect(html).toContain("Jordan Reyes");
  });

  it("rejects an UNANSWERED question rather than reading it as No", async () => {
    // The 5Q/6Q lesson applied: an unanswered question and a defaulted answer are
    // different things on a signed form. A missing key must not fall through to
    // falsy — that would silently restore the blanket "No" this work removes.
    state.flag = true;
    const body = validBody();
    body.personal.supplementaryPages = supplementaryPages({
      employment: undefined,
    });
    expect((await POST(post(body))).status).toBe(400);
  });

  it("rejects a truthy STRING as an answer", async () => {
    // Strict booleans only, matching asBoolean's use for 5Q/6Q: "false" and "no"
    // are both truthy strings, so a lenient check would read either as Yes.
    state.flag = true;
    const body = validBody();
    body.personal.supplementaryPages = supplementaryPages({ trusts: "no" });
    expect((await POST(post(body))).status).toBe(400);
  });

  it("rejects a payload with no TR2 answers at all", async () => {
    // A stale client that predates these questions must not be served a return
    // built on nine defaults it never collected.
    state.flag = true;
    const body = validBody();
    delete (body.personal as Partial<typeof body.personal>).supplementaryPages;
    expect((await POST(post(body))).status).toBe(400);
  });

  it("produces a PDF when additional supplementary pages are needed", async () => {
    state.flag = true;
    const res = await POST(
      new Request("http://localhost/api/prepared-return?format=pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withAnswers({ foreign: true, employment: true })),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/pdf");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  });
});

describe("POST /api/prepared-return?format=pdf — the customer's actual path", () => {
  const pdfPost = (body: unknown) =>
    new Request("http://localhost/api/prepared-return?format=pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("returns a downloadable PDF of the official forms", async () => {
    state.flag = true;
    const res = await POST(pdfPost(validBody()));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    // Hyphenated, not "2025/26" — a slash in a download filename is a path separator.
    expect(res.headers.get("content-disposition")).toContain(
      'filename="prepared-tax-return-2025-26.pdf"',
    );
    expect(res.headers.get("content-disposition")).not.toContain("/26.pdf");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("%PDF");
    // 1 cover + SA100 TR1–TR8 + SA103S SES1–2. Proves the guidance sheet is gone end to end.
    const { PDF } = await import("@libpdf/core");
    expect((await PDF.load(bytes)).getPageCount()).toBe(11);
  });

  it("applies the same fail-closed guards to the PDF branch, not just the HTML one", async () => {
    state.flag = true;
    const wrongYear = validBody();
    wrongYear.personal.taxYear = "2022/23";
    const res = await POST(pdfPost(wrongYear));
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("404s while the flow is dark, even for the PDF branch", async () => {
    state.flag = false;
    expect((await POST(pdfPost(validBody()))).status).toBe(404);
  });
});

describe("POST /api/prepared-return?format=boxes — the online handover", () => {
  const boxesPost = (body: unknown) =>
    new Request("http://localhost/api/prepared-return?format=boxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("returns the grouped handover rows", async () => {
    state.flag = true;
    const res = await POST(boxesPost(validBody()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      handover: {
        taxYear: string;
        business: { box: string }[];
        figures: {
          box: string;
          action: { kind: string; copyValue?: string };
        }[];
      };
    };
    expect(body.ok).toBe(true);
    expect(body.handover.taxYear).toBe("2025/26");
    expect(body.handover.business.map((r) => r.box)).toEqual([
      "1",
      "2",
      "5Q",
      "6Q",
      "7",
      "8",
    ]);
    // turnover 42,000 − expenses 9,000 = 33,000 profit, copied bare.
    const box21 = body.handover.figures.find((r) => r.box === "21");
    expect(box21?.action.copyValue).toBe("33000");
  });

  it("sends no identity or bank detail to the browser", async () => {
    state.flag = true;
    const withBank = validBody() as Record<string, unknown> & {
      personal: Record<string, unknown>;
    };
    withBank.personal.bankDetails = validBank();
    const text = await (await POST(boxesPost(withBank))).text();
    for (const secret of [
      "Jordan Reyes", // name
      "1234567890", // UTR
      "AB123456C", // NI number
      "1985-03-07", // date of birth
      "12 Example Row", // address line
      "Newcastle", // town — was missing, so a town leak would not have been caught
      "NE2 2BB", // HOME postcode (distinct from the business one shown in box 2)
      "Example Bank plc", // bank name — was missing
      "00-44-55", // sort code as typed — was missing
      "004455", // …and normalised, since the route may strip separators
      "01234567", // account number
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  // The control for the assertion above. Without it, every `not.toContain` would pass
  // just as happily against an empty body or an error response, and the test would be
  // asserting nothing at all — which is the failure mode a PII allow-list test cannot
  // afford. The business postcode is the one location value the handover is SUPPOSED to
  // carry (SES 1 box 2), so it doubles as proof the response is the real box list.
  it("still carries the business postcode, proving the leak check reads a real handover", async () => {
    state.flag = true;
    const withBank = validBody() as Record<string, unknown> & {
      personal: Record<string, unknown>;
    };
    withBank.personal.bankDetails = validBank();
    const text = await (await POST(boxesPost(withBank))).text();
    expect(text).toContain("NE1 1AA");
  });

  it("404s while the flow is dark, like every other branch", async () => {
    state.flag = false;
    expect((await POST(boxesPost(validBody()))).status).toBe(404);
  });
});

// Rich's scope reminder: "where the paper route refuses to proceed … this route must refuse
// identically, because the constraint is the taxpayer's circumstances rather than the medium."
// Parameterising over the formats is what stops the two drifting.
describe.each(["pdf", "boxes"] as const)(
  "POST /api/prepared-return?format=%s — refuses identically",
  (format) => {
    const send = (body: unknown) =>
      POST(
        new Request(`http://localhost/api/prepared-return?format=${format}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    it("400s on a tax year we hold no signed-off figures for", async () => {
      state.flag = true;
      const body = validBody();
      body.personal.taxYear = "2022/23";
      const res = await send(body);
      expect(res.status).toBe(400);
      expect(res.headers.get("content-type")).toContain("application/json");
    });

    it("400s at or above the short-form turnover limit", async () => {
      state.flag = true;
      const body = validBody();
      body.figures.turnover = 90_000;
      expect((await send(body)).status).toBe(400);
    });

    it("400s on a net loss", async () => {
      state.flag = true;
      const body = validBody();
      body.figures.totalAllowableExpenses = 50_000;
      expect((await send(body)).status).toBe(400);
    });

    it("prepares figures when additional supplementary pages are needed", async () => {
      state.flag = true;
      const body = validBody();
      body.personal.supplementaryPages = supplementaryPages({
        ukProperty: true,
      });
      expect((await send(body)).status).toBe(200);
    });

    it("400s on an unconfirmed declaration", async () => {
      state.flag = true;
      const body = validBody() as Record<string, unknown>;
      body.declaration = {
        confirmations: {},
        declarationVersion: DECLARATION_VERSION,
      };
      expect((await send(body)).status).toBe(400);
    });
  },
);

describe("POST /api/prepared-return — the authorised-case figure source", () => {
  const LEAD = "11111111-1111-4111-8111-111111111111";

  const boxesPost = (body: unknown) =>
    new Request("http://localhost/api/prepared-return?format=boxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  /**
   * Every copyable box value from the online handover, keyed by box number.
   * Reads the body ONCE — a Response body cannot be consumed twice, so a
   * per-box helper would throw on the second call in the same test.
   */
  async function boxValues(res: Response): Promise<Record<string, string>> {
    const body = (await res.json()) as {
      handover: {
        figures: { box: string; action: { copyValue?: string } }[];
      };
    };
    return Object.fromEntries(
      body.handover.figures
        .filter((f) => f.action.copyValue !== undefined)
        .map((f) => [f.box, f.action.copyValue as string]),
    );
  }

  const TOKEN_LEAD = "33333333-3333-4333-8333-333333333333";

  beforeEach(() => {
    authState.authorizedForLeadId = null;
    entitlementState.kind = "ready";
    tokenState.leads = new Map([["tok_live", TOKEN_LEAD]]);
  });

  afterEach(() => {
    authState.email = null;
    authState.caseIds = [];
    authState.authorised = null;
    authState.authorizedForLeadId = null;
    authState.preparedArtifactId = null;
    tokenState.leads = new Map();
  });

  /**
   * A signed-in customer who owns LEAD and has authorised a figure. Overrides
   * let a test spoil one field of the snapshot without rebuilding it.
   */
  function signedInWithAuthorization(
    overrides: Partial<NonNullable<typeof authState.authorised>> = {},
  ) {
    authState.email = "subbie@example.com";
    authState.caseIds = [LEAD];
    authState.authorised = {
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      box9: 31_000,
      box10: 0,
      box20: 7_250,
      box38: 6_200,
      // No car by default — most snapshots have none. Individual tests
      // override this to prove box25 reaches box28.
      box25: null,
      ...overrides,
    };
  }

  // THE POINT OF THE WHOLE PATH. The body still carries the calculator's
  // figures (42,000 / 9,000 / 8,400) and every one of them must lose to the
  // snapshot — an evidence-backed box 20 rather than a self-reported one.
  it("prepares from the SNAPSHOT and ignores the figures in the body", async () => {
    state.flag = true;
    signedInWithAuthorization();

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );

    expect(res.status).toBe(200);
    expect((await boxValues(res))["20"]).toBe("7250");
  });

  it.each(["card_required", "payment_pending", "payment_failed"])(
    "refuses clean boxes and PDF while the payment is %s",
    async (kind) => {
      state.flag = true;
      signedInWithAuthorization();
      entitlementState.kind = kind;
      for (const format of ["boxes", "pdf"]) {
        const res = await POST(
          new Request(`http://localhost/api/prepared-return?format=${format}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...validBody(),
              authorizedCase: { leadId: LEAD },
            }),
          }),
        );
        expect(res.status).toBe(409);
        expect((await res.json()).code).toBe(kind);
      }
    },
  );

  // COMPATIBILITY SHIM coverage: a tab open before this rename deploys still
  // POSTs the old body key. Without the route's fallback this would fall
  // through to the calculator branch and prepare from the body's own figures
  // (9,000) instead of the snapshot (7,250) — a silent mid-flow break on the
  // live paper-post filing path, not an error either side would see.
  it("still reads the snapshot from the OLD authorisedCase body key", async () => {
    state.flag = true;
    signedInWithAuthorization();

    const res = await POST(
      boxesPost({ ...validBody(), authorisedCase: { leadId: LEAD } }),
    );

    expect(res.status).toBe(200);
    expect((await boxValues(res))["20"]).toBe("7250");
  });

  it("takes turnover and CIS deducted from the snapshot too", async () => {
    state.flag = true;
    signedInWithAuthorization();

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );

    const boxes = await boxValues(res);
    expect(boxes["9"]).toBe("31000");
    expect(boxes["38"]).toBe("6200");
  });

  // Box 25 must feed box 28's subtraction AND appear as its own row: the
  // return loses the allowance if it does neither, and fails to reconcile
  // against itself if it does only the first — which is exactly the
  // non-reconciling return this pair of tasks exists to prevent.
  it("feeds the snapshot's box 25 into box 28's subtraction", async () => {
    state.flag = true;
    signedInWithAuthorization({ box25: 1_200 });

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );

    // box21 = box9 (31,000) − box20 (7,250) = 23,750; box28 = box21 − box25.
    expect((await boxValues(res))["28"]).toBe("22550");
  });

  it("hands box 25 itself over to the subbie to type in", async () => {
    state.flag = true;
    signedInWithAuthorization({ box25: 1_200 });

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );

    const boxes = await boxValues(res);
    expect(boxes["25"]).toBe("1200");
    // Asserted alongside box 28 so the two can never drift apart on this surface.
    expect(boxes["28"]).toBe("22550");
  });

  it("treats a null box 25 as no allowance, not a zero", async () => {
    state.flag = true;
    signedInWithAuthorization({ box25: null });

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );

    // No car ⇒ box28 equals box21 unreduced.
    expect((await boxValues(res))["28"]).toBe("23750");
  });

  // 404, not 403: the response must not confirm that someone else's lead exists.
  it("refuses a case this session does not own", async () => {
    state.flag = true;
    authState.email = "someone.else@example.com";
    authState.caseIds = ["22222222-2222-4222-8222-222222222222"];

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );
    expect(res.status).toBe(404);
  });

  it("refuses when nobody is signed in", async () => {
    state.flag = true;
    authState.email = null;

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );
    expect(res.status).toBe(404);
  });

  // The refusal that stops the guarantee being one line from useless: with no
  // snapshot the route must NOT quietly fall back to the body's figures.
  it("refuses rather than falling back when there is no authorisation", async () => {
    state.flag = true;
    authState.email = "subbie@example.com";
    authState.caseIds = [LEAD];
    authState.authorised = null;

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );
    expect(res.status).toBe(409);
  });

  // Every existing refusal still runs against the SUBSTITUTED values — a
  // snapshot is not a way past the gates a hand-posted body must clear.
  it("still refuses a snapshot from an unsupported tax year", async () => {
    state.flag = true;
    signedInWithAuthorization({ taxYear: "2022/23" });

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );
    expect(res.status).toBe(400);
  });

  it("still refuses a snapshot at or above the short-form turnover limit", async () => {
    state.flag = true;
    signedInWithAuthorization({ box9: 90_000 });

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );
    expect(res.status).toBe(400);
  });

  // A region we hold no signed-off band table for must fail the gate even
  // though the store widened the stored text to TaxRegion on the way out.
  it("still refuses a snapshot carrying an unrecognised region", async () => {
    state.flag = true;
    signedInWithAuthorization({ taxRegion: "atlantis" });

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );
    expect(res.status).toBe(400);
  });

  // The calculator must be completely unaffected: no session, no snapshot, and
  // the body's own figures are still what gets prepared.
  it("leaves the calculator path alone when no authorizedCase is sent", async () => {
    state.flag = true;
    authState.email = null;

    const res = await POST(boxesPost(validBody()));

    expect(res.status).toBe(200);
    expect((await boxValues(res))["20"]).toBe("9000");
  });

  // ⛔ THE ADDITIVE CONTRACT. `PrepareReturnForm` sends `authorizedCase` on the
  // LIVE dashboard, and this route gained `ownership` beside it rather than
  // instead of it. If this test ever has to be deleted to make a change pass,
  // that change is a flag day on the paper-post filing path.
  it("still accepts the dashboard's current body shape (authorizedCase)", async () => {
    state.flag = true;
    signedInWithAuthorization();

    const res = await POST(
      boxesPost({ ...validBody(), authorizedCase: { leadId: LEAD } }),
    );

    expect(res.status).toBe(200);
    expect((await boxValues(res))["20"]).toBe("7250");
  });

  it("reads a session ownership proof as the same claim authorizedCase makes", async () => {
    state.flag = true;
    signedInWithAuthorization();

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "session", leadId: LEAD },
      }),
    );

    expect(res.status).toBe(200);
    expect((await boxValues(res))["20"]).toBe("7250");
  });

  // Precedence, pinned: `ownership` wins over `authorizedCase`. The two name
  // DIFFERENT leads here and only one of them has a snapshot, so a route reading
  // the wrong one 409s instead of quietly preparing the same return.
  it("prefers ownership over a legacy authorizedCase in the same body", async () => {
    state.flag = true;
    signedInWithAuthorization();
    authState.caseIds = [LEAD, TOKEN_LEAD];
    authState.authorizedForLeadId = TOKEN_LEAD;

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "session", leadId: TOKEN_LEAD },
        authorizedCase: { leadId: LEAD },
      }),
    );

    expect(res.status).toBe(200);
    expect((await boxValues(res))["20"]).toBe("7250");
  });
});

/**
 * THE TOKEN DOOR — a subbie holding nothing but their upload link.
 *
 * ⛔ A TOKEN RELAXES NOTHING. It changes which lead the snapshot is read for and
 * nothing else: the identity validation, the £90k ceiling, the net-loss refusal,
 * the region gate and the tax-year gate all still stand, and the 409 for a case
 * with no authorisation is the same refusal in the same words.
 */
describe("POST /api/prepared-return — the token figure source", () => {
  const TOKEN_LEAD = "33333333-3333-4333-8333-333333333333";

  const boxesPost = (body: unknown) =>
    new Request("http://localhost/api/prepared-return?format=boxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  async function boxValues(res: Response): Promise<Record<string, string>> {
    const body = (await res.json()) as {
      handover: { figures: { box: string; action: { copyValue?: string } }[] };
    };
    return Object.fromEntries(
      body.handover.figures
        .filter((f) => f.action.copyValue !== undefined)
        .map((f) => [f.box, f.action.copyValue as string]),
    );
  }

  /** Status plus the PARSED body, so a refusal is compared whole. */
  async function read(res: Response) {
    return { status: res.status, body: (await res.json()) as unknown };
  }

  function tokenWithAuthorization(
    overrides: Partial<NonNullable<typeof authState.authorised>> = {},
  ) {
    authState.authorised = {
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      box9: 31_000,
      box10: 0,
      box20: 7_250,
      box38: 6_200,
      box25: null,
      ...overrides,
    };
    authState.authorizedForLeadId = TOKEN_LEAD;
  }

  beforeEach(() => {
    state.flag = true;
    journeyState.stepped = true;
    // ⛔ NOBODY IS SIGNED IN on any test in this block. That is the point of the
    // door: the token is the whole proof.
    authState.email = null;
    authState.caseIds = [];
    authState.authorised = null;
    authState.authorizedForLeadId = null;
    tokenState.leads = new Map([["tok_live", TOKEN_LEAD]]);
  });

  describe.each(["session", "token"] as const)(
    "recorded rendering profile for %s",
    (kind) => {
      function request(format: "preflight" | "pdf") {
        if (kind === "session") {
          authState.email = "owner@example.com";
          authState.caseIds = [TOKEN_LEAD];
        }
        return new Request(
          `http://localhost/api/prepared-return?format=${format}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ...validBody(),
              ownership:
                kind === "token"
                  ? { kind, token: "tok_live" }
                  : { kind, leadId: TOKEN_LEAD },
              renderingProfile: "legacy-v1",
            }),
          },
        );
      }
      it("new_preflight_stages_gotenberg_profile_before_payment", async () => {
        rendering.selected = "gotenberg-v1";
        const response = await POST(request("preflight"));
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toContain(
          "application/json",
        );
        expect(await response.json()).toEqual({
          ok: true,
          artifactId: "artifact-1",
          figureDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        });
        expect(artifactStore.stage).toHaveBeenLastCalledWith(
          expect.objectContaining({ renderingProfile: "gotenberg-v1" }),
        );
      });
      it("unpaid_download_refuses", async () => {
        tokenWithAuthorization();
        entitlementState.kind = "unpaid";
        try {
          expect((await POST(request("pdf"))).status).toBe(409);
          expect(rendering.render).not.toHaveBeenCalled();
        } finally {
          entitlementState.kind = "ready";
        }
      });
      it("renderer_outage_serves_ready_artifact_after_flag_toggle", async () => {
        tokenWithAuthorization();
        authState.preparedArtifactId = "original";
        rendering.lookup.mockResolvedValue({ kind: "unavailable" });
        const bytes = await storedPdfFixture();
        artifactStore.readyById.mockResolvedValueOnce({
          id: "original",
          leadId: TOKEN_LEAD,
          bytes,
        });
        const response = await POST(request("pdf"));
        expect(response.status).toBe(200);
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(
          await deliveredPdf(bytes),
        );
        expect(rendering.render).not.toHaveBeenCalled();
        expect(rendering.lookup).not.toHaveBeenCalled();
      });
      it("historical_missing_pdf_uses_original_profile", async () => {
        tokenWithAuthorization();
        authState.preparedArtifactId = "original";
        rendering.lookup.mockImplementation(
          async (artifactId, leadId, figureDigest) => ({
            kind: "bound",
            binding: {
              artifactId,
              leadId,
              figureDigest,
              profile: "gotenberg-v1",
            },
          }),
        );
        const response = await POST(request("pdf"));
        expect(response.status).toBe(200);
        expect(rendering.render).toHaveBeenCalledWith(
          expect.objectContaining({ profile: "gotenberg-v1" }),
        );
        expect(artifactStore.latestReady).toHaveBeenLastCalledWith(
          TOKEN_LEAD,
          expect.any(String),
          "original",
          "gotenberg-v1",
        );
      });
      it("replacement_profile_mismatch_refuses", async () => {
        tokenWithAuthorization();
        authState.preparedArtifactId = "original";
        rendering.lookup.mockResolvedValue({ kind: "unavailable" });
        expect((await POST(request("pdf"))).status).toBe(503);
        expect(rendering.render).not.toHaveBeenCalled();
      });
      it("explicit_retry_can_prepare_after_failure", async () => {
        rendering.selected = "gotenberg-v1";
        artifactStore.stage.mockClear();
        preflightEffects.saveAuthorization.mockClear();
        preflightEffects.chargeFilingFee.mockClear();
        // The conversion was forwarded, but its response was lost. Do not replay it.
        rendering.render.mockRejectedValueOnce(
          new Error("conversion_response_lost"),
        );
        const failed = await POST(request("preflight"));
        expect(failed.status).toBe(503);
        expect(await failed.json()).toMatchObject({
          ok: false,
          error: expect.stringContaining("before paying"),
        });
        expect(rendering.render).toHaveBeenCalledTimes(1);
        expect(artifactStore.stage).not.toHaveBeenCalled();
        expect(authState.authorised).toBeNull();
        expect(preflightEffects.saveAuthorization).not.toHaveBeenCalled();
        expect(preflightEffects.chargeFilingFee).not.toHaveBeenCalled();
        // Only this separate caller request starts a new conversion.
        const retried = await POST(request("preflight"));
        expect(retried.status).toBe(200);
        expect(rendering.render).toHaveBeenCalledTimes(2);
        expect(artifactStore.stage).toHaveBeenCalledTimes(1);
        expect(artifactStore.stage).toHaveBeenLastCalledWith(
          expect.objectContaining({ renderingProfile: "gotenberg-v1" }),
        );
        expect(await retried.json()).toMatchObject({
          ok: true,
          artifactId: "artifact-1",
        });
        expect(preflightEffects.saveAuthorization).not.toHaveBeenCalled();
        expect(preflightEffects.chargeFilingFee).not.toHaveBeenCalled();
      });
      it("historical_unbound_authorization_stays_legacy", async () => {
        tokenWithAuthorization();
        rendering.selected = "gotenberg-v1";
        expect((await POST(request("preflight"))).status).toBe(200);
        expect(rendering.render).toHaveBeenLastCalledWith(
          expect.objectContaining({ profile: "legacy-v1" }),
        );
      });
    },
  );

  it("validates filing details before authorization without disclosing clean figures", async () => {
    const body = {
      ...validBody(),
      ownership: { kind: "token", token: "tok_live" },
    };
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      artifactId: "artifact-1",
      figureDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(artifactStore.stage).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: TOKEN_LEAD,
        bytes: expect.any(Uint8Array),
      }),
    );
    expect(liveFigure).toHaveBeenCalledWith({
      kind: "lead",
      leadId: TOKEN_LEAD,
    });
    expect(authState.authorised).toBeNull();
  });

  it("prepares the same private PDF for a verified dashboard case before payment", async () => {
    authState.email = "owner@example.com";
    authState.caseIds = ["dashboard-lead"];
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...validBody(),
          ownership: { kind: "session", leadId: "dashboard-lead" },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(artifactStore.stage).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: "dashboard-lead",
        bytes: expect.any(Uint8Array),
      }),
    );
    expect(liveFigure).toHaveBeenCalledWith({
      kind: "profile",
      leadId: "dashboard-lead",
      profileId: "profile_1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
    });
  });

  it("ignores old filing drafts when preparing a financial-only pack", async () => {
    const draftValues = Object.fromEntries(
      FILING_DRAFT_KEYS.map((key) => [key, ""]),
    );
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...validBody(),
          draftValues,
          ownership: { kind: "token", token: "tok_live" },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(artifactStore.stage).toHaveBeenCalled();
    expect(markReviewed).not.toHaveBeenCalled();
  });

  it("ignores old supplementary answers and leaves those fields for handwriting", async () => {
    const body = validBody();
    body.personal.supplementaryPages = supplementaryPages({ ukProperty: true });
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          ownership: { kind: "token", token: "tok_live" },
        }),
      }),
    );
    expect(response.status).toBe(200);
  });

  afterEach(() => {
    authState.authorised = null;
    authState.authorizedForLeadId = null;
    authState.preparedArtifactId = null;
    tokenState.leads = new Map();
  });

  it("prepares from the snapshot of the lead the TOKEN resolves to", async () => {
    tokenWithAuthorization();

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "token", token: "tok_live" },
      }),
    );

    expect(res.status).toBe(200);
    const boxes = await boxValues(res);
    // The body still carries the calculator's 42,000 / 9,000 / 8,400 and every
    // one of them loses to the snapshot.
    expect(boxes["20"]).toBe("7250");
    expect(boxes["9"]).toBe("31000");
    expect(boxes["38"]).toBe("6200");
  });

  it("downloads the purchased PDF through a receipt even without an upload token, sign-in or new-purchase flag", async () => {
    tokenWithAuthorization();
    journeyState.stepped = false;
    tokenState.leads.clear();
    receiptState.resolve.mockResolvedValue({
      leadId: TOKEN_LEAD,
      original: {
        id: "purchased-authorization",
        figures: authState.authorised,
        artifactId: "purchased-artifact",
        authorizedAt: "2026-10-01",
        seq: 1,
      },
    });
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=pdf", {
        method: "POST",
        body: JSON.stringify({
          downloadToken: "a".repeat(64),
          figures: { turnover: 1 },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    expect(receiptState.resolve).toHaveBeenCalledWith("a".repeat(64));
  });
  it("returns only the receipt’s purchased figures as a private table without rendering", async () => {
    tokenWithAuthorization();
    const figures = { ...authState.authorised };
    receiptState.resolve.mockResolvedValue({
      leadId: TOKEN_LEAD,
      original: { figures, artifactId: "original" },
    });
    tokenWithAuthorization({ box9: 70000 });
    rendering.render.mockClear();
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=boxes", {
        method: "POST",
        body: JSON.stringify({ downloadToken: "a".repeat(64) }),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(
      body.handover.figures.find((r: { box: string }) => r.box === "9").action
        .copyValue,
    ).toBe("31000");
    expect(rendering.render).not.toHaveBeenCalled();
  });
  it("delivers the receipt's purchased original rather than a later authorization", async () => {
    tokenWithAuthorization();
    const figures = { ...authState.authorised };
    receiptState.resolve.mockResolvedValue({
      leadId: TOKEN_LEAD,
      original: {
        id: "purchased-authorization",
        figures,
        artifactId: "purchased-artifact",
        authorizedAt: "2026-10-01",
        seq: 1,
      },
    });
    tokenWithAuthorization({ box9: 70000 });
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=pdf", {
        method: "POST",
        body: JSON.stringify({ downloadToken: "a".repeat(64) }),
      }),
    );
    expect(response.status).toBe(200);
    expect(rendering.render).toHaveBeenCalledWith(
      expect.objectContaining({
        snapshot: expect.objectContaining({ box9: 31000 }),
      }),
    );
  });
  it.each(["preflight", "html"])(
    "a download receipt cannot prepare or access %s",
    async (format) => {
      tokenWithAuthorization();
      receiptState.resolve.mockClear();
      const response = await POST(
        new Request(`http://localhost/api/prepared-return?format=${format}`, {
          method: "POST",
          body: JSON.stringify({
            downloadToken: "a".repeat(64),
            ...validBody(),
          }),
        }),
      );
      expect(response.status).toBe(404);
      expect(receiptState.resolve).not.toHaveBeenCalled();
    },
  );
  it("refuses an invalid or revoked receipt instead of falling through to anonymous figures", async () => {
    tokenWithAuthorization();
    receiptState.resolve.mockResolvedValue(null);
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=pdf", {
        method: "POST",
        body: JSON.stringify({ downloadToken: "invalid", ...validBody() }),
      }),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).not.toBe("application/pdf");
  });

  it("updates the stored PDF guidance after payment without asking for identity again", async () => {
    tokenWithAuthorization();
    authState.preparedArtifactId = "artifact-1";
    const bytes = await storedPdfFixture();
    artifactStore.readyById.mockResolvedValueOnce({
      id: "artifact-1",
      leadId: TOKEN_LEAD,
      bytes,
    });
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownership: { kind: "token", token: "tok_live" },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      await deliveredPdf(bytes),
    );
    expect(artifactStore.readyById).toHaveBeenCalledWith(
      "artifact-1",
      TOKEN_LEAD,
      expect.stringMatching(/^[0-9a-f]{64}$/),
    );
  });

  // ⛔ THE ATTACK. A link holder must not be able to name somebody else's lead
  // beside their own token. `authorizedForLeadId` is pinned to the token's lead,
  // so a route that read the body's id would find no snapshot and 409 — this
  // test fails on a route that reads it, and passes only on one that does not.
  it("ignores an authorizedCase posted alongside the token", async () => {
    tokenWithAuthorization();
    // A signed-in session for a DIFFERENT lead, to make the wrong read as
    // reachable as it would be in production.
    authState.email = "attacker@example.com";
    authState.caseIds = ["44444444-4444-4444-8444-444444444444"];

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "token", token: "tok_live" },
        authorizedCase: { leadId: "44444444-4444-4444-8444-444444444444" },
      }),
    );

    expect(res.status).toBe(200);
    expect((await boxValues(res))["20"]).toBe("7250");
  });

  it("refuses a token that resolves to no lead", async () => {
    tokenWithAuthorization();

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "token", token: "tok_bogus" },
      }),
    );

    expect((await read(res)).status).toBe(404);
  });

  /**
   * ⛔ THE TOKEN BRANCH IS GATED ON THE JOURNEY FLAG (16 Sep 2026).
   *
   * The route's own `PAPER_POST_FLOW_ENABLED` guard is SHARED with the dashboard
   * and the anonymous mode, and is true in production. The only screen offering a
   * token holder this route is `/upload/<token>/return`, which also needs
   * `TOKEN_JOURNEY_STEPPED` — absent from production — so without this gate a
   * holder of any production upload link could take the clean, unstamped pack.
   */
  it("refuses a token EXACTLY as it refuses an unknown one while the stepped journey is off", async () => {
    tokenWithAuthorization();

    entitlementState.kind = "unpaid";

    // ⚠️ The flag-off probe uses a token that RESOLVES, so removing the gate
    // makes this a 200 with a prepared return. A bogus token would 404 either
    // way and the test would pass against no gate at all.
    journeyState.stepped = false;
    const gated = await read(
      await POST(
        boxesPost({
          ...validBody(),
          ownership: { kind: "token", token: "tok_live" },
        }),
      ),
    );

    journeyState.stepped = true;
    const unknown = await read(
      await POST(
        boxesPost({
          ...validBody(),
          ownership: { kind: "token", token: "tok_never_existed" },
        }),
      ),
    );

    // Compared whole, body included: a distinguishable refusal would be an
    // enumeration oracle.
    expect(gated).toEqual(unknown);
    expect(gated.status).toBe(404);
  });

  it("keeps the paid filing table available when new token purchases are disabled", async () => {
    tokenWithAuthorization();
    journeyState.stepped = false;
    entitlementState.kind = "ready";
    const response = await POST(
      boxesPost({ ownership: { kind: "token", token: "tok_live" } }),
    );
    expect(response.status).toBe(200);
    expect((await boxValues(response))["20"]).toBe("7250");
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("allows only a confirmed paid PDF download when the stepped journey is disabled", async () => {
    tokenWithAuthorization();
    journeyState.stepped = false;
    entitlementState.kind = "ready";
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownership: { kind: "token", token: "tok_live" },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(
      new TextDecoder().decode((await response.arrayBuffer()).slice(0, 5)),
    ).toBe("%PDF-");
  });

  it("⛔ leaves the SESSION branch preparing a return with the stepped journey off", async () => {
    // Production has this flag unset and a live paper-post dashboard. Gating the
    // whole route, or the shared snapshot read, would have stopped it dead.
    journeyState.stepped = false;
    authState.email = "subbie@example.com";
    authState.caseIds = [TOKEN_LEAD];
    tokenWithAuthorization();

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "session", leadId: TOKEN_LEAD },
      }),
    );

    expect(res.status).toBe(200);
    expect((await boxValues(res))["20"]).toBe("7250");
  });

  // ⛔ NON-ENUMERATION. Any difference at all between these two — status, error
  // string, an extra field — makes this route an oracle for which tokens were
  // ever real.
  it("answers an unknown token and an expired one identically", async () => {
    tokenWithAuthorization();

    const unknown = await read(
      await POST(
        boxesPost({
          ...validBody(),
          ownership: { kind: "token", token: "tok_never_existed" },
        }),
      ),
    );
    const expired = await read(
      await POST(
        boxesPost({
          ...validBody(),
          ownership: { kind: "token", token: "tok_expired" },
        }),
      ),
    );

    expect(unknown).toEqual(expired);
    expect(unknown.status).toBe(404);
  });

  // The 409 is SHARED with the session branch, deliberately: same status, same
  // sentence, because it is the same fact about the case.
  it("refuses with the same 409 as the session branch when there is no authorisation", async () => {
    authState.authorised = null;

    const tokenRefusal = await read(
      await POST(
        boxesPost({
          ...validBody(),
          ownership: { kind: "token", token: "tok_live" },
        }),
      ),
    );

    // The session branch's own refusal for the same fact, for comparison.
    authState.email = "subbie@example.com";
    authState.caseIds = [TOKEN_LEAD];
    const sessionRefusal = await read(
      await POST(
        boxesPost({
          ...validBody(),
          ownership: { kind: "session", leadId: TOKEN_LEAD },
        }),
      ),
    );

    expect(tokenRefusal.status).toBe(409);
    expect(tokenRefusal).toEqual(sessionRefusal);
  });

  // ── A token relaxes NOTHING ────────────────────────────────────────────────
  it("still refuses a snapshot from an unsupported tax year", async () => {
    tokenWithAuthorization({ taxYear: "2022/23" });

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "token", token: "tok_live" },
      }),
    );
    expect(res.status).toBe(400);
  });

  it("still refuses a snapshot at or above the short-form turnover limit", async () => {
    tokenWithAuthorization({ box9: 90_000 });

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "token", token: "tok_live" },
      }),
    );
    expect(res.status).toBe(400);
  });

  it("serves a loss through the paid online guide without exposing a negative profit box", async () => {
    tokenWithAuthorization({ box9: 10_000, box20: 12_000 });

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "token", token: "tok_live" },
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    const rows = body.handover.figures as {
      box: string;
      action: { copyValue?: string };
    }[];
    expect(
      rows.find((row) => row.box === "21")?.action.copyValue,
    ).toBeUndefined();
    expect(rows.find((row) => row.box === "22")?.action.copyValue).toBe("2000");
    expect(rows.find((row) => row.box === "32")?.action.copyValue).toBe("2000");
    expect(rows.some((row) => ["33", "34", "35"].includes(row.box))).toBe(
      false,
    );
  });

  it("still refuses a snapshot carrying an unrecognised region", async () => {
    tokenWithAuthorization({ taxRegion: "atlantis" });

    const res = await POST(
      boxesPost({
        ...validBody(),
        ownership: { kind: "token", token: "tok_live" },
      }),
    );
    expect(res.status).toBe(400);
  });

  it("ignores identity from the body for a handwritten paid pack", async () => {
    tokenWithAuthorization();
    const body = validBody();
    body.personal.utr = "12345"; // not 10 digits

    const res = await POST(
      boxesPost({ ...body, ownership: { kind: "token", token: "tok_live" } }),
    );
    expect(res.status).toBe(200);
  });

  it("does not fabricate or require an online declaration for a handwritten pack", async () => {
    tokenWithAuthorization();
    const body = validBody() as Record<string, unknown>;
    delete body.declaration;

    const res = await POST(
      boxesPost({ ...body, ownership: { kind: "token", token: "tok_live" } }),
    );
    expect(res.status).toBe(200);
  });
});

describe("question-free paid pack", () => {
  beforeEach(() => {
    state.flag = true;
    journeyState.stepped = true;
    tokenState.leads = new Map([["tok_live", "lead-paid"]]);
    authState.authorised = null;
    authState.preparedArtifactId = null;
    entitlementState.kind = "ready";
    artifactStore.stage.mockClear();
    artifactStore.markReady.mockClear();
  });
  it("preflights a trading loss as an online guide without staging an unsigned PDF", async () => {
    const base = await liveFigure();
    liveFigure.mockResolvedValueOnce({
      ...base,
      figure: {
        ...base.figure,
        result: {
          ...base.figure.result,
          boxes: {
            ...base.figure.result.boxes,
            box9: 3312,
            box10: 0,
            box20: 21242,
            box21: -17930,
            box28: 0,
            box31: 0,
            box38: 663,
          },
          expenses: { ...base.figure.result.expenses, totalPence: 2124200 },
          taxDuePence: 0,
          overpaidPence: 66300,
        },
      },
    });
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=preflight", {
        method: "POST",
        body: JSON.stringify({
          ownership: { kind: "token", token: "tok_live" },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      delivery: "online",
      figureDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(artifactStore.stage).not.toHaveBeenCalled();
  });
  it.each(["token", "session"])(
    "recovers purchased source detail without consulting live documents for %s",
    async (kind) => {
      const { demoSnapshot, demoResult, demoAnswers, demoApplied } =
        await import("@/app/dev/return-preview/fixture");
      const { buildCalculationBreakdown } = await import(
        "@/lib/filing/calculation-breakdown"
      );
      authState.authorised = {
        ...demoSnapshot,
        calculationBreakdown: buildCalculationBreakdown(
          demoResult,
          "rest_of_uk",
          "2025/26",
          demoAnswers,
          demoApplied,
        ),
      };
      authState.email = "owner@example.com";
      authState.caseIds = ["lead-paid"];
      liveFigure.mockClear();
      const response = await POST(
        new Request("http://localhost/api/prepared-return?format=pdf", {
          method: "POST",
          body: JSON.stringify({
            ownership:
              kind === "token"
                ? { kind, token: "tok_live" }
                : { kind, leadId: "lead-paid" },
          }),
        }),
      );
      expect(response.status).toBe(200);
      const { PDF } = await import("@libpdf/core");
      const pdf = await PDF.load(new Uint8Array(await response.arrayBuffer()));
      const text = pdf
        .getPages()
        .slice(11)
        .flatMap((page) =>
          page
            .extractText()
            .lines.flatMap((line) =>
              line.spans.flatMap((span) => span.chars.map((char) => char.char)),
            ),
        )
        .join("");
      expect(text).toContain("Public liability insurance");
      expect(text).toContain("Exact expense total");
      expect(text).toContain("£5,000.00");
      expect(text).toContain("20%");
      expect(liveFigure).not.toHaveBeenCalled();
    },
  );
  it.each(["token", "session"])(
    "prepares privately without identity or declaration for %s",
    async (kind) => {
      authState.email = "owner@example.com";
      authState.caseIds = ["lead-paid"];
      const ownership =
        kind === "token"
          ? { kind, token: "tok_live" }
          : { kind, leadId: "lead-paid" };
      const response = await POST(
        new Request("http://localhost/api/prepared-return?format=preflight", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ownership }),
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        ok: true,
        artifactId: "artifact-1",
        figureDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      expect(artifactStore.stage).toHaveBeenCalledWith(
        expect.objectContaining({
          leadId: "lead-paid",
          bytes: expect.any(Uint8Array),
        }),
      );
    },
  );
  it("does not fall back to anonymous output for malformed explicit ownership", async () => {
    const response = await POST(
      new Request("http://localhost/api/prepared-return?format=pdf", {
        method: "POST",
        body: JSON.stringify({ ...validBody(), ownership: { kind: "token" } }),
      }),
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).not.toBe("application/pdf");
  });
  it.each(["pdf", "boxes", "html", ""])(
    "never releases unpaid output through %s",
    async (format) => {
      authState.authorised = {
        taxYear: "2025/26",
        taxRegion: "rest_of_uk",
        box9: 30000,
        box10: 0,
        box20: 5000,
        box38: 6000,
        box25: null,
      };
      entitlementState.kind = "payment_pending";
      const response = await POST(
        new Request(`http://localhost/api/prepared-return?format=${format}`, {
          method: "POST",
          body: JSON.stringify({
            ownership: { kind: "token", token: "tok_live" },
          }),
        }),
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "payment_pending" });
      expect(artifactStore.stage).not.toHaveBeenCalled();
    },
  );
});

const revisionDownload = vi.hoisted(() => ({
  owned: true,
  view: vi.fn(),
  result: { kind: "error", code: "revision_required" } as Record<
    string,
    unknown
  >,
  download: vi.fn(),
  original: vi.fn(async () => null),
}));
vi.mock("@/lib/return-revisions/ownership", () => ({
  resolveRevisionOwnership: async () =>
    revisionDownload.owned ? { leadId: "lead", taxYear: "2025/26" } : null,
}));
vi.mock("@/lib/return-revisions/download", () => ({
  downloadRevision: revisionDownload.download,
  downloadDependencies: () => ({}),
}));
vi.mock("@/lib/return-revisions/original", () => ({
  readOriginalPaidReturn: revisionDownload.original,
}));
describe("selected revised PDF", () => {
  beforeEach(() => {
    state.flag = true;
    revisionDownload.owned = true;
    revisionDownload.download.mockReset();
    revisionDownload.download.mockImplementation(
      async () => revisionDownload.result,
    );
  });
  function revisionRequest() {
    return new Request("http://localhost/api/prepared-return?format=pdf", {
      method: "POST",
      body: JSON.stringify({
        ownership: { kind: "token", token: "private" },
        revisionId: "revision",
      }),
    });
  }
  it("refuses draft PDFs", async () => {
    revisionDownload.result = { kind: "error", code: "revision_required" };
    expect((await POST(revisionRequest())).status).toBe(409);
  });
  it("returns selected published bytes", async () => {
    revisionDownload.result = {
      id: "pdf",
      bytes: new Uint8Array([37, 80, 68, 70]),
    };
    const res = await POST(revisionRequest());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(
      revisionDownload.result.bytes,
    );
  });
  it("refuses foreign proof before reading a revision", async () => {
    revisionDownload.owned = false;
    expect((await POST(revisionRequest())).status).toBe(404);
    expect(revisionDownload.download).not.toHaveBeenCalled();
  });
});

it("regenerates an expired original from the bound original instead of a later authorization", async () => {
  state.flag = true;
  entitlementState.kind = "ready";
  const original = {
    taxYear: "2025/26",
    taxRegion: "rest_of_uk",
    box9: 30000,
    box10: 0,
    box20: 5000,
    box38: 6000,
    box25: null,
    box24_1: null,
  };
  authState.email = "customer@example.com";
  authState.caseIds = ["lead"];
  authState.authorised = { ...original, box20: 15000 };
  revisionDownload.original.mockResolvedValue({
    id: "original",
    figures: original,
    artifactId: "original-pdf",
  } as never);
  try {
    const res = await POST(
      new Request("http://localhost/api/prepared-return?format=pdf", {
        method: "POST",
        body: JSON.stringify({
          ownership: { kind: "session", leadId: "lead" },
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(artifactStore.stage).toHaveBeenCalledWith(
      expect.objectContaining({ replacesArtifactId: "original-pdf" }),
    );
    const { PDF } = await import("@libpdf/core");
    const pages = (
      await PDF.load(new Uint8Array(await res.arrayBuffer()))
    ).getPages();
    const text = pages
      .map((p) =>
        p
          .extractText()
          .lines.map((l) =>
            l.spans.map((s) => s.chars.map((c) => c.char).join("")).join(""),
          )
          .join(" "),
      )
      .join(" ");
    expect(text).toContain("SA103S box 20 allowable expenses: £5,000");
    expect(text).not.toContain("revision");
  } finally {
    revisionDownload.original.mockResolvedValue(null);
  }
});

vi.mock("@/lib/return-revisions/view", () => ({
  loadRevisionView: revisionDownload.view,
}));
describe("paid revision filing table", () => {
  const request = () =>
    new Request("http://localhost/api/prepared-return?format=boxes", {
      method: "POST",
      body: JSON.stringify({
        ownership: { kind: "token", token: "private" },
        revisionId: "revision",
      }),
    });
  beforeEach(() => {
    state.flag = true;
    revisionDownload.owned = true;
    revisionDownload.view.mockReset();
    revisionDownload.download.mockClear();
  });
  it("returns only the selected published snapshot without rendering a PDF", async () => {
    revisionDownload.view.mockResolvedValue({
      kind: "published",
      selected: {
        status: "published",
        snapshot: {
          taxYear: "2025/26",
          taxRegion: "rest_of_uk",
          box9: 42000,
          box10: 0,
          box20: 9000,
          box38: 8400,
          box25: 800,
          box24_1: null,
        },
      },
    });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(
      (await response.json()).handover.figures.find(
        (r: { box: string }) => r.box === "9",
      ).action.copyValue,
    ).toBe("42000");
    expect(revisionDownload.download).not.toHaveBeenCalled();
  });
  it("refuses an unpublished revision instead of showing the original figures", async () => {
    revisionDownload.view.mockResolvedValue({
      kind: "draft",
      selected: { status: "draft" },
    });
    expect((await POST(request())).status).toBe(409);
  });
  it("does not read a revision for foreign ownership", async () => {
    revisionDownload.owned = false;
    expect((await POST(request())).status).toBe(404);
    expect(revisionDownload.view).not.toHaveBeenCalled();
  });
});
