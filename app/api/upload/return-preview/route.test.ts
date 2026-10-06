/**
 * `POST /api/upload/return-preview` — the watermarked preview, behind the upload token.
 *
 * What this file has to hold, beyond "it returns a PDF":
 *  - unknown, expired, revoked AND unreadable tokens are one indistinguishable answer;
 *  - the lead whose figures are read comes from the token and never from the body;
 *  - the document carries no identity, asserted at the route boundary as well as in the PDF
 *    unit test, because `personal` is built here;
 *  - the token, which is a credential, never comes back in a body, a header or the bytes.
 */

import { readFileSync } from "node:fs";
import { PDF } from "@libpdf/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type HmrcCombField,
  SA100_DOB_COMB,
  SA100_RETURN_FIRST_PAGE,
  SA103S_UTR_COMB,
} from "@/config/hmrc-pdf-layout";

const flags = vi.hoisted(() => ({
  customerDashboardEnabled: true,
  paperPostEnabled: true,
  taxonomySignedOff: true,
  /**
   * The ONE form year `public/hmrc/` holds templates for, overridable per test.
   *
   * ⚠️ NULL MEANS "use the real constant", so every other test in this file runs
   * against the shipped value. It exists because the form-year guard is
   * otherwise unreachable: recompute refuses a year it has no signed-off rates
   * for FIRST, and today exactly one year has both. The state that reaches it is
   * real and foreseeable though — rates signed off for a new year while
   * `public/hmrc/` still holds last year's forms, or the reverse — which is why
   * it is constructed here rather than written off as dead code.
   */
  formTemplateVersion: null as string | null,
}));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.customerDashboardEnabled;
  },
}));
vi.mock("@/config/hmrc-pdf-layout", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/hmrc-pdf-layout")>();
  return {
    ...actual,
    get SA_PDF_TEMPLATE_VERSION() {
      return flags.formTemplateVersion ?? actual.SA_PDF_TEMPLATE_VERSION;
    },
  };
});
vi.mock("@/config/paper-post", () => ({
  get PAPER_POST_FLOW_ENABLED() {
    return flags.paperPostEnabled;
  },
}));
vi.mock("@/config/expense-categories", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/expense-categories")>();
  return {
    ...actual,
    get EXPENSE_TAXONOMY_SIGNED_OFF() {
      return flags.taxonomySignedOff;
    },
  };
});

/**
 * A complete answer set: every unconditional question answered, so `caseFigureFrom` reaches
 * "ready" rather than "outstanding". Copied in shape from the authorise route's own fixtures,
 * because the two routes must agree about what a finished case looks like.
 */
const COMPLETE_ANSWERS = vi.hoisted((): unknown[] => [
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
  {
    questionId: "disposal_proceeds",
    kind: "disposal_proceeds",
    proceedsPence: 0,
  },
  { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
]);

const state = vi.hoisted(() => ({
  sessionEmail: "owned@example.com" as string | null,
  sessionCases: [{ leadId: "lead-1", taxYear: "2025/26", taxRegion: null }] as {
    leadId: string;
    taxYear: string;
    taxRegion: null;
  }[],
  /** Null is the store's documented collapse of unknown / expired / revoked. */
  leadFromToken: "lead-from-token" as string | null,
  /** Null means the lead row could not be read at all, never "rest of UK". */
  taxContext: { taxYear: "2025/26", taxRegion: null } as {
    taxYear: string | null;
    taxRegion: string | null;
  } | null,
  answers: COMPLETE_ANSWERS,
  proposals: { kind: "none" } as { kind: string; proposals?: unknown[] },
  answerScopes: new Map<string, string | null>() as ReadonlyMap<
    string,
    string | null
  > | null,
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    state.sessionEmail
      ? {
          status: "ok",
          profile: { id: "profile-1", email: state.sessionEmail },
        }
      : { status: "signed-out" },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => state.sessionCases,
}));

const findLeadForUnexpiredToken = vi.fn(
  async (_token: string) => state.leadFromToken,
);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: (token: string) =>
      findLeadForUnexpiredToken(token),
  }),
}));

const taxContextFor = vi.fn(async (_leadId: string) => state.taxContext);
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ taxContextFor: (id: string) => taxContextFor(id) }),
}));

// Spies rather than bare stubs: WHICH lead and WHICH owner these reads are scoped to is the
// difference between previewing this case and previewing a stranger's.
const listAnswers = vi.fn(
  async (_leadId: string): Promise<unknown[]> => state.answers,
);
const listMethodLocks = vi.fn(
  async (_owner: unknown): Promise<unknown[]> => [],
);
const listVehicles = vi.fn(async (_owner: unknown): Promise<unknown[]> => []);
const listAnswerScopes = vi.fn(
  async (_leadId: string): Promise<ReadonlyMap<string, string | null> | null> =>
    state.answerScopes,
);
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: (leadId: string) => listAnswers(leadId),
    listMethodLocks: (owner: unknown) => listMethodLocks(owner),
    listVehicles: (owner: unknown) => listVehicles(owner),
    listAnswerScopes: (leadId: string) => listAnswerScopes(leadId),
  }),
}));

const loadCaseProposals = vi.fn(async (_leadId: string) => state.proposals);
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: (leadId: string) => loadCaseProposals(leadId),
}));

/**
 * The real HMRC templates, read off disk. `loadFilingTemplates` reads them through the
 * Cloudflare ASSETS binding, which does not exist under Vitest — but the bytes must be real,
 * because every assertion below is about the document that actually comes out.
 */
vi.mock("@/lib/filing/load-templates", () => ({
  loadFilingTemplates: async () => ({
    sa100: new Uint8Array(
      readFileSync(
        new URL("../../../../public/hmrc/SA100-2026.pdf", import.meta.url),
      ),
    ),
    sa103s: new Uint8Array(
      readFileSync(
        new URL("../../../../public/hmrc/SA103S-2026.pdf", import.meta.url),
      ),
    ),
  }),
}));

/**
 * A pass-through spy over the real `fillPreviewReturnPdf`, so the ROUTE'S OWN half of the
 * identity guarantee can be asserted.
 *
 * ⚠️ WHY THIS EXISTS AT ALL. The document-level assertion below cannot see what this route
 * decides: `fillPreviewReturnPdf` strips identifiers from whatever it is handed, so building
 * `personal` as `identifiers: "printed"` with a real UTR still produces a clean PDF. That is
 * defence in depth working, and it is also why the output test alone would let this route
 * start carrying a UTR through and never notice. Proven by mutation: the printed-personal
 * mutation leaves the output test green and kills only the test below.
 */
const preparedForPreview = vi.fn();
vi.mock("@/lib/filing/preview-return", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/filing/preview-return")>();
  return {
    ...actual,
    fillPreviewReturnPdf: (
      prepared: Parameters<typeof actual.fillPreviewReturnPdf>[0],
      templates: Parameters<typeof actual.fillPreviewReturnPdf>[1],
    ) => {
      preparedForPreview(prepared);
      return actual.fillPreviewReturnPdf(prepared, templates);
    },
  };
});

import { PREVIEW_STAMP_TEXT } from "@/lib/filing/preview-return";
import { POST } from "./route";

/** A token distinctive enough that any leak of it into a response is unmistakable. */
const TOKEN = "tok_PREVIEW_SECRET_0123456789";

function post(body: unknown): Request {
  return new Request("http://localhost/api/upload/return-preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const tokenBody = { ownership: { kind: "token", token: TOKEN } };

async function bytesOf(response: Response): Promise<Uint8Array> {
  return new Uint8Array(await response.arrayBuffer());
}

/** All of a rendered document's text, in reading order, whitespace squashed out. */
async function allText(bytes: Uint8Array): Promise<string> {
  const doc = await PDF.load(bytes);
  return doc
    .getPages()
    .map((page) =>
      page
        .extractText()
        .lines.map((l) =>
          l.spans.map((s) => s.chars.map((c) => c.char).join("")).join(""),
        )
        .join(" "),
    )
    .join(" ");
}

/**
 * One page's characters in CONTENT-STREAM order. The preview stamp is rotated 45 degrees, so
 * each of its glyphs lands on its own baseline and reading-order extraction scatters and
 * reverses them; stream order keeps one `drawText` call's glyphs contiguous. Same helper, and
 * the same reason, as lib/filing/preview-return.test.ts.
 */
async function pageStreamText(
  bytes: Uint8Array,
  pageIndex: number,
): Promise<string> {
  const doc = await PDF.load(bytes);
  return doc
    .getPages()
    [pageIndex].extractText()
    .lines.flatMap((l) => l.spans.flatMap((s) => s.chars))
    .map((c, fallback) => ({
      char: c.char,
      order: c.sequenceIndex ?? fallback,
    }))
    .sort((a, b) => a.order - b.order)
    .map((c) => c.char)
    .join("");
}

/** HMRC draws one comb grid across both forms: every single-character cell is 13.7pt wide. */
const CELL_WIDTH = 13.7;

/** The characters sitting INSIDE this comb's own cells, left to right. */
async function combChars(
  bytes: Uint8Array,
  pageIndex: number,
  comb: HmrcCombField,
): Promise<string> {
  const doc = await PDF.load(bytes);
  return doc
    .getPages()
    [pageIndex].extractText()
    .lines.flatMap((l) =>
      l.spans.flatMap((s) =>
        s.chars.map((c) => ({
          char: c.char,
          x: c.bbox.x,
          baseline: c.baseline,
        })),
      ),
    )
    .filter(
      (c) =>
        !/\s/.test(c.char) &&
        Math.abs(c.baseline - comb.baselineY) < 0.5 &&
        comb.cellXs.some((x) => c.x >= x && c.x < x + CELL_WIDTH),
    )
    .sort((a, b) => a.x - b.x)
    .map((c) => c.char)
    .join("");
}

/** Cover (0) + SA100 TR1-TR8 (1-8), then SES 1, then SES 2. */
const SES1_OUTPUT_PAGE = 9;
const DOB_OUTPUT_PAGE = SA100_DOB_COMB.page - SA100_RETURN_FIRST_PAGE + 1;

beforeEach(() => {
  flags.customerDashboardEnabled = true;
  state.sessionEmail = "owned@example.com";
  state.sessionCases = [
    { leadId: "lead-1", taxYear: "2025/26", taxRegion: null },
  ];
  flags.paperPostEnabled = true;
  flags.taxonomySignedOff = true;
  flags.formTemplateVersion = null;
  state.leadFromToken = "lead-from-token";
  state.taxContext = { taxYear: "2025/26", taxRegion: null };
  state.answers = COMPLETE_ANSWERS;
  state.proposals = { kind: "none" };
  state.answerScopes = new Map();
  findLeadForUnexpiredToken.mockClear();
  taxContextFor.mockClear();
  listAnswers.mockClear();
  listMethodLocks.mockClear();
  listVehicles.mockClear();
  listAnswerScopes.mockClear();
  loadCaseProposals.mockClear();
  preparedForPreview.mockClear();
});

describe("POST /api/upload/return-preview", () => {
  it("returns a stamped PDF, inline, for a live token with a complete figure", async () => {
    const response = await POST(post(tokenBody));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    // INLINE, not attachment: this is shown on the page they decide from.
    expect(response.headers.get("content-disposition")).toBe(
      'inline; filename="tax-return-preview-2025-26.pdf"',
    );

    const bytes = await bytesOf(response);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("%PDF");
    // The route's own half of success criterion 5: the bytes that leave HERE are stamped,
    // not merely the bytes some helper produced in isolation.
    const doc = await PDF.load(bytes);
    expect(doc.getPages().length).toBeGreaterThan(1);
    for (let i = 0; i < doc.getPages().length; i++) {
      expect(
        await pageStreamText(bytes, i),
        `page ${i} carries no preview stamp`,
      ).toContain(PREVIEW_STAMP_TEXT);
    }
  });

  it("reads the figure against the lead the TOKEN resolved, never a lead id in the body", async () => {
    // The whole attack this route's ownership shape exists to stop: a body-named case would be
    // an attacker-chosen lead with nothing between it and a document of that case's figures.
    const response = await POST(
      post({
        ownership: {
          kind: "token",
          token: TOKEN,
          leadId: "someone-elses-lead",
        },
        leadId: "someone-elses-lead",
      }),
    );

    expect(response.status).toBe(200);
    expect(findLeadForUnexpiredToken).toHaveBeenCalledWith(TOKEN);
    for (const spy of [listAnswers, listAnswerScopes, loadCaseProposals]) {
      expect(spy).toHaveBeenCalledWith("lead-from-token");
    }
    // A token proves the CASE, never the PERSON, so the per-person artefacts are lead-scoped.
    for (const spy of [listMethodLocks, listVehicles]) {
      expect(spy).toHaveBeenCalledWith({
        kind: "lead",
        leadId: "lead-from-token",
      });
    }
  });

  it("answers unknown, expired, revoked and unreadable tokens identically", async () => {
    // FOUR upstream states, one answer. The first three are already collapsed into a single
    // null by the store; the last two are states this route could tell apart and must not,
    // because a 400-versus-404 split is itself an oracle for "that token was real".
    const probes: { label: string; arrange: () => void }[] = [
      {
        label: "unknown, expired or revoked",
        arrange: () => {
          state.leadFromToken = null;
        },
      },
      {
        label: "lead row unreadable",
        arrange: () => {
          state.taxContext = null;
        },
      },
      {
        label: "lead has no tax year",
        arrange: () => {
          state.taxContext = { taxYear: null, taxRegion: null };
        },
      },
    ];

    for (const probe of probes) {
      state.leadFromToken = "lead-from-token";
      state.taxContext = { taxYear: "2025/26", taxRegion: null };
      probe.arrange();

      const response = await POST(post(tokenBody));
      expect(response.status, probe.label).toBe(404);
      // toEqual on the parsed body, never the status alone: an extra field naming the cause
      // would enumerate just as well as a different status.
      await expect(response.json(), probe.label).resolves.toEqual({
        error: "not_found",
      });
      expect(response.headers.get("content-type"), probe.label).not.toBe(
        "application/pdf",
      );
    }
  });

  it("refuses while questions are outstanding, and names no figure in the refusal", async () => {
    state.answers = [];

    const response = await POST(post(tokenBody));

    expect(response.status).toBe(409);
    // Exact equality is the assertion: it proves the body carries a code and NOTHING else, so
    // no refund, no box and no total leaks out of a case that is not finished.
    await expect(response.json()).resolves.toEqual({
      error: "questions_outstanding",
    });
  });

  it("404s when the paper-post flow is off", async () => {
    flags.paperPostEnabled = false;
    const response = await POST(post(tokenBody));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not_found" });
    // Nothing is even looked up while the flow is dark.
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
  });

  it("404s when the expense taxonomy is not signed off", async () => {
    flags.taxonomySignedOff = false;
    const response = await POST(post(tokenBody));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not_found" });
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
  });

  it("builds a return with no identifier fields on it at all", async () => {
    // The route's OWN half of the identity guarantee: what it hands the PDF layer. The printed
    // member of `PreparedSa100` carries these three keys; the handwritten member does not have
    // them at all, so their ABSENCE is the assertion, not their emptiness.
    await POST(post(tokenBody));

    const prepared = preparedForPreview.mock.calls[0]?.[0] as {
      sa100: Record<string, unknown>;
    };
    expect(prepared.sa100.identifiers).toBe("handwritten");
    for (const key of ["utr", "nino", "dateOfBirth", "address"]) {
      expect(Object.keys(prepared.sa100)).not.toContain(key);
    }
  });

  it("puts no UTR, no National Insurance number and no date of birth in the document", async () => {
    const bytes = await bytesOf(await POST(post(tokenBody)));
    const text = await allText(bytes);

    // `personal` is built HERE, so this is the assertion that breaks if a future change builds
    // it as `identifiers: "printed"` and starts carrying the three identifiers through.
    expect(await combChars(bytes, DOB_OUTPUT_PAGE, SA100_DOB_COMB)).toBe("");
    expect(await combChars(bytes, SES1_OUTPUT_PAGE, SA103S_UTR_COMB)).toBe("");
    // Nothing NI-number-shaped anywhere on any page.
    expect(text.replace(/\s+/g, "")).not.toMatch(/[A-Z]{2}\d{6}[A-D]/);
  });

  it("never returns the token, in the body, the headers or the bytes", async () => {
    const response = await POST(post(tokenBody));

    for (const [, value] of response.headers.entries()) {
      expect(value).not.toContain(TOKEN);
    }
    const bytes = await bytesOf(response);
    expect(new TextDecoder("latin1").decode(bytes)).not.toContain(TOKEN);
  });

  it("never returns the token in a refusal body either", async () => {
    state.leadFromToken = null;
    const response = await POST(post(tokenBody));
    expect(JSON.stringify(await response.json())).not.toContain(TOKEN);
    for (const [, value] of response.headers.entries()) {
      expect(value).not.toContain(TOKEN);
    }
  });

  it("renders the same preview for a verified dashboard case", async () => {
    const response = await POST(
      post({ ownership: { kind: "session", leadId: "lead-1" } }),
    );
    expect(response.status).toBe(200);
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
    expect(listMethodLocks).toHaveBeenCalledWith({
      kind: "profile",
      profileId: "profile-1",
    });
  });

  it("refuses a dashboard case outside the verified session", async () => {
    const response = await POST(
      post({ ownership: { kind: "session", leadId: "theirs" } }),
    );
    expect(response.status).toBe(404);
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
    expect(listAnswers).not.toHaveBeenCalled();
  });

  it("refuses a body with no ownership proof at all", async () => {
    const response = await POST(post({ leadId: "lead-1" }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "bad_request" });
  });

  it("refuses rather than previewing an understated return while statements are unprocessed", async () => {
    // Same rule as the authorise route: missing proposals omit every bank-derived expense,
    // which lowers the refund invisibly. A preview of that number is a preview of a figure we
    // would then refuse to commit.
    state.proposals = { kind: "awaiting_processing" };
    const response = await POST(post(tokenBody));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "statements_awaiting_processing",
    });
  });

  it("503s rather than guessing when the answer scopes cannot be read", async () => {
    state.answerScopes = null;
    const response = await POST(post(tokenBody));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "answer_scopes_unavailable",
    });
  });

  it("refuses a tax year we hold no RATES for, at the recompute layer", async () => {
    // ⚠️ THE EXACT CODE, not either of two. This used to accept
    // `unsupported_tax_year` OR `unsupported_form_year`, which made it unable to
    // fail: whichever guard fired, the assertion held, so deleting one of them
    // would have gone unnoticed. Recompute's refusal is what actually happens
    // here, and the form-year guard below it has its own test.
    state.taxContext = { taxYear: "2022/23", taxRegion: null };

    const response = await POST(post(tokenBody));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "unsupported_tax_year",
    });
    expect(response.headers.get("content-type")).not.toBe("application/pdf");
  });
});

/**
 * THE THREE REFUSALS THE CLOSE PAGE'S OWN GATE CANNOT SEE.
 *
 * `ReturnCloseBody` decides whether to offer a card on whether the preview
 * rendered, precisely because these three live here and nowhere upstream: the
 * figure gate on the page and `POST /api/dashboard/authorize` both pass a case
 * that hits any of them. So each one is the difference between a subbie being
 * shown a document they can buy and being sold one `/api/prepared-return` would
 * then refuse to produce. None of the three was tested.
 */
describe("POST /api/upload/return-preview — refusing where the paid pack refuses", () => {
  it("refuses at or above the short form's turnover ceiling", async () => {
    // SA103S is the SHORT page and HMRC sized box 9's comb to suit: five
    // whole-pound cells, so £100,000 physically does not fit and `placeCombChars`
    // would throw on the sixth digit. A subbie here needs SA103F. £95,000 sits
    // above the £90,000 limit and still inside five digits, so this exercises the
    // ceiling rather than the comb.
    state.answers = COMPLETE_ANSWERS.map((a) =>
      (a as { kind: string }).kind === "turnover_declared"
        ? { ...(a as object), turnoverPence: 9_500_000 }
        : a,
    );

    const response = await POST(post(tokenBody));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "turnover_above_short_form_limit",
    });
    expect(response.headers.get("content-type")).not.toBe("application/pdf");
  });

  it("refuses a net loss rather than drawing a minus sign into a pound cell", async () => {
    // Box 21 is derived with no clamp, so a negative figure's "-" would be drawn
    // into a whole-pound comb cell as though it were a digit. A loss belongs in
    // box 22, which this flow does not model. Built the way a real one arises:
    // a tiny turnover under a full year of the use-of-home flat rate.
    state.answers = [
      ...COMPLETE_ANSWERS.filter(
        (a) =>
          (a as { kind: string }).kind !== "turnover_declared" &&
          (a as { kind: string }).kind !== "use_of_home_hours",
      ),
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 100,
        cisDeductedPence: 0,
      },
      // 101+ hours a month is the top flat-rate band (£26), and the month count
      // is asked only once the hours answer yields a rate, so both are needed or
      // the case comes back `outstanding` instead.
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 101,
      },
      {
        questionId: "use_of_home_months",
        kind: "use_of_home_months",
        monthsWorkedFromHome: 12,
      },
    ];

    const response = await POST(post(tokenBody));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: "net_loss" });
    expect(response.headers.get("content-type")).not.toBe("application/pdf");
  });

  it("refuses a year we hold RATES for but no FORM, rather than printing another year's layout", async () => {
    // ⚠️ THE STATE THIS MODELS. `config/tax-rates.ts` and `public/hmrc/` are
    // signed off separately and can move apart: rates for a new year landing
    // before its templates do (or the reverse) puts a case past recompute and
    // into this guard. Without it the subbie would be previewing this year's
    // layout while believing they were looking at another year's return.
    flags.formTemplateVersion = "2024-25";

    const response = await POST(post(tokenBody));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "unsupported_form_year",
    });
    expect(response.headers.get("content-type")).not.toBe("application/pdf");
  });
});
