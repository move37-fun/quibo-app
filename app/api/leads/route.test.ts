import { beforeEach, describe, expect, it, vi } from "vitest";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import { TAX_YEAR, TAX_YEAR_OPTIONS } from "@/config/tax-rates";

/**
 * These tests exist for ONE invariant: the tax year is mandatory at capture.
 *
 * `leads.tax_year` is NOT NULL (20260812120000), so a request without a usable year
 * must be refused HERE with a 400 the form can show. If it slipped through, the
 * insert would fail and the subbie would see "Could not save your details" on a form
 * they filled in correctly — the lead lost, with nothing telling them what to fix.
 *
 * The store is MOCKED rather than left as the in-memory stub, because the assertion
 * is about what the route hands the store (the exact year, unmodified) and about
 * whether it reaches the store at all — `memoryLeadStore.all()` isn't on the
 * `LeadStore` interface, so capturing `save` is both simpler and more precise.
 */
const saved = vi.hoisted(() => ({
  leads: [] as Record<string, unknown>[],
  // Controllable store result, so a failed (or duplicate) insert can be
  // simulated by the provisioning tests below without touching the
  // tax-year tests, which never set it and so keep getting a successful save.
  saveResult: { ok: true, id: "lead_1" } as {
    ok: boolean;
    id?: string;
    error?: string;
  },
}));

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    save: async (lead: Record<string, unknown>) => {
      saved.leads.push(lead);
      return saved.saveResult;
    },
  }),
}));

/**
 * Provisioning is mocked at the `provisionCapturedLead` seam rather than at its two
 * dependencies, because what this route owns is WHEN it is called and what happens
 * when it fails — the account/token mechanics are Task 1's tests.
 */
const provisioning = vi.hoisted(() => ({
  calls: [] as { leadId: string; email: string; name: string }[],
  result: { account: true, token: "tok_1" } as {
    account: boolean;
    token?: string;
  },
  throws: false,
}));

vi.mock("@/lib/leads/provision", () => ({
  provisionCapturedLead: async (input: {
    leadId: string;
    email: string;
    name: string;
  }) => {
    provisioning.calls.push(input);
    if (provisioning.throws) throw new Error("provisioning exploded");
    return provisioning.result;
  },
}));

import { POST } from "./route";

/** A complete, valid capture body; each test overrides just the field under test. */
function body(overrides: Record<string, unknown> = {}) {
  return {
    product: "plumber",
    source: "plumber-tax-calculator",
    name: "Dave Smith",
    mobile: "07700 900123",
    email: "dave@example.com",
    consent: true,
    taxYear: TAX_YEAR,
    ...overrides,
  };
}

function post(payload: Record<string, unknown>): Request {
  return new Request("http://localhost/api/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

beforeEach(() => {
  saved.leads = [];
});

describe("POST /api/leads — the tax year is mandatory", () => {
  it("captures the lead with the year it was given", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(201);
    expect(saved.leads).toHaveLength(1);
    expect(saved.leads[0].taxYear).toBe(TAX_YEAR);
  });

  it("accepts every year the calculator offers, not just the current one", async () => {
    // A subbie can claim four years back, so the mandate must not narrow to TAX_YEAR.
    for (const year of TAX_YEAR_OPTIONS) {
      saved.leads = [];
      const res = await POST(post(body({ taxYear: year })));
      expect(res.status, `year ${year}`).toBe(201);
      expect(saved.leads[0].taxYear).toBe(year);
    }
  });

  it("400s when the year is missing, and saves nothing", async () => {
    const { taxYear: _omitted, ...withoutYear } = body();
    const res = await POST(post(withoutYear));
    expect(res.status).toBe(400);
    // The refusal must be terminal: a 400 that still inserted would be the worst of
    // both worlds (a row written, an error shown).
    expect(saved.leads).toHaveLength(0);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: expect.stringContaining("tax year"),
    });
  });

  it("400s on a year we don't offer rather than storing it verbatim", async () => {
    // Not cosmetic: the admin categorise route stamps this year onto every proposal as
    // the year whose rules the claim runs under, and recompute refuses a year it holds
    // no signed-off figures for. An unrecognised year is an unworkable lead.
    for (const year of ["1999/00", "2025-26", "2026/27", ""]) {
      saved.leads = [];
      const res = await POST(post(body({ taxYear: year })));
      expect(res.status, `year ${JSON.stringify(year)}`).toBe(400);
      expect(saved.leads).toHaveLength(0);
    }
  });

  it("400s on a non-string year instead of coercing it", async () => {
    for (const year of [2025, null, true, ["2025/26"], { year: "2025/26" }]) {
      saved.leads = [];
      const res = await POST(post(body({ taxYear: year })));
      expect(res.status, `year ${JSON.stringify(year)}`).toBe(400);
      expect(saved.leads).toHaveLength(0);
    }
  });

  it("does not accept a year that only differs by surrounding whitespace", async () => {
    // Deliberate: the year is validated against the list, not trimmed-then-trusted, so
    // no padded variant can reach the column. The calculator never sends one — this
    // pins the choice so a future "be lenient" trim can't creep back in unnoticed.
    const res = await POST(post(body({ taxYear: ` ${TAX_YEAR} ` })));
    expect(res.status).toBe(400);
    expect(saved.leads).toHaveLength(0);
  });
});

/**
 * The WhatsApp opt-in is no longer a separate answer: WEB_CONSENT_STATEMENT now names
 * WhatsApp as one of the channels for the service, so a successful capture (which already
 * requires `consent: true`) agrees to it as part of that one statement. The route sets
 * `whatsappOptIn: true` unconditionally, server-side — there is no client-supplied value
 * to trust or distrust.
 */
describe("POST /api/leads — the WhatsApp permission rides the main consent", () => {
  it("records whatsappOptIn: true on every successful capture", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(201);
    expect(saved.leads[0]).toMatchObject({ whatsappOptIn: true });
  });

  it("ignores a client-supplied whatsappOptIn: false — it cannot suppress the permission", async () => {
    // The field is server-determined now, exactly like consentMethod: a caller must not
    // be able to talk its way out of a permission the statement it just agreed to grants.
    const res = await POST(post(body({ whatsappOptIn: false })));
    expect(res.status).toBe(201);
    expect(saved.leads[0]).toMatchObject({ whatsappOptIn: true });
  });

  it("writes no whatsappOptInStatementVersion — that field no longer exists", async () => {
    await POST(post(body()));
    expect(saved.leads[0]).not.toHaveProperty("whatsappOptInStatementVersion");
  });
});

/**
 * taxYearSource distinguishes an answered year from a defaulted one.
 *
 * ⚠️ THIS FLIPPED ON 2026-09-03 and the flip is the point of the test. It used to
 * assert 'stated', correctly, because the calculator asked the subbie which year
 * they were claiming for. That question is gone (Rich: "just assume it's this
 * year"), so the value now always arrives as the container's default and calling
 * it 'stated' would record an answer nobody gave. The whole reason the column
 * exists is to keep those two apart, and its index covers the 'assumed' rows
 * precisely so they can be found and corrected later — so a regression here is
 * not cosmetic, it is the loss of that worklist.
 */
describe("POST /api/leads — the tax year is recorded as assumed", () => {
  it("records a web capture's tax year as assumed, now that we do not ask", async () => {
    const res = await POST(post(body({ taxYear: "2025/26" })));
    expect(res.status).toBe(201);
    expect(saved.leads[0]).toMatchObject({ taxYearSource: "assumed" });
  });

  // The year itself is still REQUIRED and still recorded — removing the question
  // must not quietly stop populating a NOT NULL column.
  it("still records the tax year itself", async () => {
    await POST(post(body({ taxYear: "2025/26" })));
    expect(saved.leads[0]).toMatchObject({ taxYear: "2025/26" });
  });
});

/**
 * TRIPWIRE, not a feature test: /api/leads records a WhatsApp permission purely on the
 * strength of WEB_CONSENT_STATEMENT.text naming the channel. If a future rewording drops
 * "WhatsApp" from that sentence, `whatsappOptIn: true` above becomes an unfounded record —
 * this test fails first and says why, rather than the drift going unnoticed.
 */
/**
 * The monthly figure the calculator collected, now persisted on the lead
 * (Stage 2, Task 1) so a later task can choose which link to send a
 * returning subbie: /estimate/[token] with a figure, /upload/[token] without.
 *
 * Parsed through parsedMonthlyPay — the SAME helper
 * app/api/leads/from-lead-form/route.ts uses, extracted to
 * lib/leads/monthly-pay.ts — so the two capture paths can never disagree
 * about what a valid figure is. Absent is valid and stays NULL; a
 * present-but-invalid figure is a 400, never silently dropped, because a
 * figure we drop here is one the estimate page would have to ask for again.
 */
describe("POST /api/leads — the monthly figure", () => {
  it("persists the monthly figure the calculator collected", async () => {
    const res = await POST(post(body({ monthlyPay: "3,000" })));
    expect(res.status).toBe(201);
    expect(saved.leads[0].declaredMonthlyPay).toBe(3000);
  });

  it("stays undefined (NULL on save) when the field is absent", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(201);
    expect(saved.leads[0].declaredMonthlyPay).toBeUndefined();
  });

  it("rejects a monthly figure that is not a positive money value", async () => {
    const res = await POST(post(body({ monthlyPay: "0" })));
    expect(res.status).toBe(400);
    expect(saved.leads).toHaveLength(0);
  });

  it("rejects a monthly figure that does not parse as money", async () => {
    const res = await POST(post(body({ monthlyPay: "not a number" })));
    expect(res.status).toBe(400);
    expect(saved.leads).toHaveLength(0);
  });
});

describe("WEB_CONSENT_STATEMENT — must name WhatsApp", () => {
  it("mentions WhatsApp in the text a lead agrees to", () => {
    expect(WEB_CONSENT_STATEMENT.text).toMatch(/WhatsApp/);
  });
});

describe("POST /api/leads — provisioning the account and token", () => {
  beforeEach(() => {
    provisioning.calls = [];
    provisioning.result = { account: true, token: "tok_1" };
    provisioning.throws = false;
    saved.saveResult = { ok: true, id: "lead_1" };
  });

  it("provisions the saved lead and returns its token", async () => {
    const response = await POST(post(body()));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      id: "lead_1",
      token: "tok_1",
    });
    expect(provisioning.calls).toEqual([
      { leadId: "lead_1", email: "dave@example.com", name: "Dave Smith" },
    ]);
  });

  it("does not provision when the insert failed", async () => {
    // THE ORDERING GUARANTEE. Provisioning runs strictly after a successful insert,
    // so a failed capture cannot leave an orphan auth.users row — the residue
    // lib/privacy/erasure-map.ts documents for the Facebook path, which creates the
    // account first. Asserted on call count, since the residue is invisible in the
    // response.
    saved.saveResult = { ok: false, error: "Could not save your details." };

    const response = await POST(post(body()));

    expect(response.status).toBe(500);
    expect(provisioning.calls).toEqual([]);
  });

  it("does not provision a duplicate that wrote no row", async () => {
    // Unreachable from the web form today (it sets no consentEvidenceRef), but the
    // rule is "provision what was inserted", and `ok:false` with an id is exactly
    // the shape that would otherwise mint a second token on an existing lead.
    saved.saveResult = { ok: false, id: "lead_existing" };

    await POST(post(body()));

    expect(provisioning.calls).toEqual([]);
  });

  it("still returns 201 when provisioning fails outright", async () => {
    // A lead is what the campaign paid for. Losing one because GoTrue was
    // rate-limited would be strictly worse than provisioning it by hand.
    provisioning.throws = true;

    const response = await POST(post(body()));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ ok: true });
  });

  it("omits the token when none was minted", async () => {
    provisioning.result = { account: false };

    const response = await POST(post(body()));
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(201);
    expect(payload.token).toBeUndefined();
  });

  /**
   * THE ACCOUNT FLAG IS THE HONESTY OF THE DONE SCREEN.
   *
   * Provisioning is best-effort — `provisionCapturedLead` never throws and reports
   * failure in its result — so on a GoTrue outage the lead saves, no `auth.users`
   * row exists, and this route still returns 201. The done screen promises "your
   * account is ready" off this flag, so discarding it would put that promise on
   * screen for a subbie who has no account: the same prohibition the retired
   * "THIS PATH HAS NO ACCOUNT YET" comment carried, re-created in the opposite
   * direction. The two failure modes below must therefore both read as false.
   */
  it("reports that the account was created", async () => {
    const response = await POST(post(body()));

    await expect(response.json()).resolves.toMatchObject({ account: true });
  });

  it("reports a failed account as false, alongside the saved lead", async () => {
    provisioning.result = { account: false, token: "tok_1" };

    const response = await POST(post(body()));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      account: false,
      token: "tok_1",
    });
  });

  it("reports account:false when provisioning threw outright", async () => {
    // The `.catch()` in the route leaves `provisioned` undefined, which must read
    // as "no account", not as "unknown" — the screen has no third state.
    provisioning.throws = true;

    const response = await POST(post(body()));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      account: false,
    });
  });
});
