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

/**
 * The email lookup Stage 2 added (Task 3), controllable per test.
 *
 * `existing` is what `findLeadByEmail` resolves to: a row for an address already on
 * file, null for one never seen before (which is ALSO what a query error returns,
 * deliberately, so the insert branch is the failure mode).
 */
const lookup = vi.hoisted(() => ({
  emails: [] as string[],
  existing: null as {
    id: string;
    mobile: string | null;
    declaredMonthlyPay: number | null;
  } | null,
}));

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    save: async (lead: Record<string, unknown>) => {
      saved.leads.push(lead);
      return saved.saveResult;
    },
    findLeadByEmail: async (email: string) => {
      lookup.emails.push(email);
      return lookup.existing;
    },
  }),
}));

/**
 * The return-link send (Task 4), mocked at its own seam: what this route owns is
 * WHICH lead it sends to and that the HTTP response does not vary on the outcome.
 * Throttling, token reuse, link choice and audit are that module's own tests.
 */
const returnLink = vi.hoisted(() => ({
  calls: [] as {
    leadId: string;
    mobile: string | null;
    declaredMonthlyPay: number | null;
  }[],
  result: { sent: true, status: "sent", maskedMobile: "•••0123" } as {
    status: "sent" | "recent" | "failed";
    sent: boolean;
    maskedMobile: string | null;
  },
}));

vi.mock("@/lib/leads/return-link", () => ({
  sendReturnLink: async (input: {
    leadId: string;
    mobile: string | null;
    declaredMonthlyPay: number | null;
  }) => {
    returnLink.calls.push(input);
    return returnLink.result;
  },
}));

/**
 * Provisioning is mocked at the `provisionCapturedLead` seam rather than at its two
 * dependencies, because what this route owns is WHEN it is called and what happens
 * when it fails — the account/token mechanics are Task 1's tests.
 */
const provisioning = vi.hoisted(() => ({
  calls: [] as { leadId: string; email: string; name: string }[],
  result: {
    account: true,
    token: "tok_1",
    link: "https://quibo.test/upload/tok_1",
  } as {
    account: boolean;
    token?: string;
    link?: string;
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

/**
 * The WhatsApp send is mocked at the `sendIntakeLink` seam, not at Twilio: the three
 * consent gates inside it are lib/whatsapp/intake-send.ts's own contract and are
 * already exercised through the lead-form path. What THIS route owns is whether it
 * calls the shared sender at all, on which branch, and with what.
 */
const intakeSend = vi.hoisted(() => ({
  calls: [] as {
    leadId: string;
    mobile: string;
    name: string;
    declaredMonthlyPay: string;
    link: string;
    whatsappNamedInConsent: boolean;
    source: string;
  }[],
  throws: false,
}));

vi.mock("@/lib/whatsapp/intake-send", () => ({
  sendIntakeLink: async (input: (typeof intakeSend.calls)[number]) => {
    intakeSend.calls.push(input);
    if (intakeSend.throws) throw new Error("twilio exploded");
    return { messageSent: true };
  },
}));

vi.mock("@/lib/estimate/link", () => ({
  estimateLinkFor: (token: string) => `https://quibo.test/estimate/${token}`,
}));

import { POST } from "./route";

/** A complete, valid capture body; each test overrides just the field under test. */
function body(overrides: Record<string, unknown> = {}) {
  return {
    product: "plumber",
    tradeSelection: "plumber",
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
  // Reset the Stage 2 lookup for EVERY test, not just the returning-branch ones:
  // a leaked `existing` would silently divert an unrelated capture test down the
  // returning branch, where nothing is saved and the assertions would read as an
  // unrelated regression.
  lookup.emails = [];
  lookup.existing = null;
  returnLink.calls = [];
  returnLink.result = { sent: true, status: "sent", maskedMobile: "•••0123" };
  intakeSend.calls = [];
  intakeSend.throws = false;
  provisioning.result = {
    account: true,
    token: "tok_1",
    link: "https://quibo.test/upload/tok_1",
  };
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

  it("keeps optional advanced answers for the capture snapshot", async () => {
    const res = await POST(
      post(
        body({
          cisDeducted: 0,
          materials: 120,
          expenses: 500,
        }),
      ),
    );

    expect(res.status).toBe(201);
    expect(saved.leads[0]).toMatchObject({
      cisDeducted: 0,
      materials: 120,
      expenses: 500,
    });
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

/**
 * STAGE 2: one lead per email.
 *
 * The whole stage lands here — an address already on file stops producing a second
 * `leads` row with a second account and a second upload token, and instead gets a
 * text pointing back at the one it already has.
 *
 * TWO PROPERTIES ARE ONLY ENFORCEABLE AT THIS CALL SITE, so they are pinned here
 * rather than in lib/leads/return-link.test.ts:
 *
 * 1. The mobile texted comes from the ROW WE LOOKED UP, never from the request. A
 *    POSTed mobile reaching the send would let anyone type a stranger's address with
 *    their own phone number and receive that stranger's journey link, which opens a
 *    claim holding a UTR, an NI number and bank details.
 * 2. The HTTP response never varies with whether a message actually went. `sent` is
 *    false for a lead with no mobile, an unset BASE_URL and a Twilio failure, and a
 *    body that reflected any of those would be an oracle for probing which addresses
 *    are on file.
 *
 * The residual asymmetry is ACCEPTED, not a defect: a returning address answers 200
 * `{ ok, returning, maskedMobile }` and a new one 201 `{ ok, id, account, token? }`,
 * because one journey continues and the other begins. The spec records that the
 * deduplication reveals whether an address is known to Quibo. Do not widen it.
 */
/**
 * What `leads.mobile` ACTUALLY HOLDS for a web capture: free text, exactly as typed,
 * because this route stores `body.mobile.trim()` raw and only the sibling
 * `from-lead-form` route normalises on write (lib/admin/phone.ts documents the design).
 *
 * ⚠️ DO NOT "TIDY" THIS BACK TO E.164. These fixtures used to hold `+447700900123`,
 * which quietly encoded the other route's normalisation into a test of this one and hid
 * a send that Twilio rejected for every web-captured lead. The route's job is to hand
 * `sendReturnLink` the stored value UNCHANGED; making it dialable is that module's job,
 * and its own tests pin it.
 */
const STORED_MOBILE = "07400 900123";

describe("POST /api/leads — a returning address is not captured twice", () => {
  beforeEach(() => {
    provisioning.calls = [];
    provisioning.result = { account: true, token: "tok_new" };
    provisioning.throws = false;
    saved.saveResult = { ok: true, id: "lead_1" };
  });

  it("creates no second lead for an address already on file", async () => {
    lookup.existing = {
      id: "lead-1",
      mobile: STORED_MOBILE,
      declaredMonthlyPay: null,
    };

    const res = await POST(post(body({ email: "dave@example.com" })));

    expect(res.status).toBe(200);
    // No insert, and no provisioning: a second token on a lead that already has one
    // is half the bug this stage exists to fix, and it would be a credential the
    // subbie never asked for that staff revocation of the first does not close.
    expect(saved.leads).toHaveLength(0);
    expect(provisioning.calls).toEqual([]);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      returning: true,
      returnLinkStatus: "sent",
      maskedMobile: "•••0123",
    });
  });

  it("still inserts and provisions for an address never seen before", async () => {
    lookup.existing = null;

    const res = await POST(post(body({ email: "new@example.com" })));

    expect(res.status).toBe(201);
    expect(saved.leads).toHaveLength(1);
    expect(returnLink.calls).toEqual([]);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      id: "lead_1",
      account: true,
      token: "tok_new",
    });
  });

  it("texts the mobile ON THE LEAD, never the one in the request body", async () => {
    // THE MOST DANGEROUS LINE IN THE ROUTE. The body below carries an attacker's
    // number against a known address; the link must go to the number already on file.
    lookup.existing = {
      id: "lead-1",
      mobile: STORED_MOBILE,
      declaredMonthlyPay: 3000,
    };

    await POST(post(body({ mobile: "07999 999999" })));

    expect(returnLink.calls).toEqual([
      {
        leadId: "lead-1",
        mobile: STORED_MOBILE,
        declaredMonthlyPay: 3000,
      },
    ]);
  });

  it("reports failed delivery instead of claiming a send", async () => {
    lookup.existing = {
      id: "lead-1",
      mobile: STORED_MOBILE,
      declaredMonthlyPay: null,
    };

    returnLink.result = { sent: true, status: "sent", maskedMobile: "•••0123" };
    const delivered = await POST(post(body()));
    returnLink.result = {
      sent: false,
      status: "failed",
      maskedMobile: "•••0123",
    };
    const failed = await POST(post(body()));

    expect(failed.status).toBe(delivered.status);
    expect((await delivered.json()).returnLinkStatus).toBe("sent");
    expect((await failed.json()).returnLinkStatus).toBe("failed");
  });

  it("returns neither the lead id nor the upload token on the returning branch", async () => {
    // The token is the CREDENTIAL. It reaches the subbie by SMS to a number we
    // already hold, and must never reach whoever typed the address into the form.
    lookup.existing = {
      id: "lead-1",
      mobile: STORED_MOBILE,
      declaredMonthlyPay: null,
    };

    const res = await POST(post(body()));
    const payload = (await res.json()) as Record<string, unknown>;

    expect(payload.token).toBeUndefined();
    expect(payload.id).toBeUndefined();
  });

  it("still answers success-shaped for a lead with no mobile to text", async () => {
    // `sent: false` with a null mask: nothing went, and the response says exactly
    // what it says for a lead that was texted, bar the mask the client renders as
    // "the mobile we have on file".
    lookup.existing = { id: "lead-1", mobile: null, declaredMonthlyPay: null };
    returnLink.result = { sent: false, status: "failed", maskedMobile: null };

    const res = await POST(post(body()));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      returning: true,
      returnLinkStatus: "failed",
      maskedMobile: null,
    });
  });

  it("looks the address up only after validation rejects a bad body", async () => {
    // The lookup is a database read on a public, unauthenticated route: a request
    // that was never going to be captured must not buy one.
    const { taxYear: _omitted, ...withoutYear } = body();

    const res = await POST(post(withoutYear));

    expect(res.status).toBe(400);
    expect(lookup.emails).toEqual([]);
  });

  it("looks the address up as submitted, leaving case to the store", async () => {
    // Trimmed, exactly as the insert below trims it, so the two can never disagree
    // about which address was captured. NOT lower-cased here: case-insensitivity is
    // the store's rule (`ilike` in Supabase, a normalised compare in the stub), and
    // folding it in the route would give this path a second definition of "the same
    // address" that could drift from the one the query actually applies.
    //
    // A PADDED address never reaches this point at all: `looksLikeEmail` runs on the
    // raw value and its pattern forbids whitespace, so "  a@b.co  " is a 400 above.
    await POST(post(body({ email: "Dave@Example.com" })));

    expect(lookup.emails).toEqual(["Dave@Example.com"]);
  });
});

/**
 * The WhatsApp send at capture (Gabriel, 22 Sep 2026).
 *
 * Asserted at the `sendIntakeLink` seam: the three consent gates inside it belong to
 * lib/whatsapp/intake-send.ts and are exercised through the lead-form path. What this
 * route owns is WHICH branch sends, what link it sends, and that a failure cannot cost
 * us the lead.
 */
describe("POST /api/leads — WhatsApps the journey link at capture", () => {
  it("sends once on a new capture, through the shared sender", async () => {
    const res = await POST(post(body({ monthlyPay: "3,000" })));

    expect(res.status).toBe(201);
    expect(intakeSend.calls).toHaveLength(1);
    expect(intakeSend.calls[0].source).toBe("web_capture");
    expect(intakeSend.calls[0].mobile).toBe("07700 900123");
    expect(intakeSend.calls[0].name).toBe("Dave Smith");
  });

  it("asserts the consent wording named the channel", async () => {
    // Not a formality: the sender REFUSES on false, and web capture's whole right to
    // open this channel rests on WEB_CONSENT_STATEMENT naming it. A route that passed
    // false here would silently never message anyone.
    await POST(post(body({ monthlyPay: "3,000" })));

    expect(intakeSend.calls[0].whatsappNamedInConsent).toBe(true);
  });

  it("points at the estimate page when a monthly figure was declared", async () => {
    await POST(post(body({ monthlyPay: "3,000" })));

    expect(intakeSend.calls[0].link).toBe("https://quibo.test/estimate/tok_1");
    // Passed as a string so declaredEstimateFrom can route to the figure-quoting
    // template; a number would not reach the same branch.
    expect(intakeSend.calls[0].declaredMonthlyPay).toBe("3000");
  });

  it("falls back to the upload page when no figure was declared", async () => {
    // ⛔ THE DISTINCTION IS LOAD-BEARING. Twilio substitutes a variable's SAMPLE when
    // it is undefined, so routing a figure-less lead to the estimate template would
    // deliver a made-up refund range to someone we calculated nothing for. An empty
    // string is what intakeTemplateFor reads as "no figure".
    await POST(post(body()));

    expect(intakeSend.calls[0].link).toBe("https://quibo.test/upload/tok_1");
    expect(intakeSend.calls[0].declaredMonthlyPay).toBe("");
  });

  it("does not send on the returning branch", async () => {
    // A returning subbie is re-texted over WhatsApp by lib/leads/return-link.ts on its own
    // throttle. WhatsApping them too would be a second message about the same journey,
    // and the returning branch is deliberately not a conversion.
    lookup.existing = {
      id: "lead_existing",
      mobile: "07700 900999",
      declaredMonthlyPay: 2000,
    };

    const res = await POST(post(body()));

    expect(res.status).toBe(200);
    expect(intakeSend.calls).toEqual([]);
    expect(returnLink.calls).toHaveLength(1);
  });

  it("does not send when no token was minted", async () => {
    // Nothing to link to. Sending the figure-free template with no link would deliver
    // the template's SAMPLE link, which points at neither this subbie nor anything.
    provisioning.result = { account: true, token: undefined, link: undefined };

    const res = await POST(post(body()));

    expect(res.status).toBe(201);
    expect(intakeSend.calls).toEqual([]);
  });

  it("still captures the lead when the send throws", async () => {
    // sendIntakeLink documents that it never throws; this asserts the route does not
    // depend on that, because a 500 here would lose a lead the campaign paid for.
    intakeSend.throws = true;

    const res = await POST(post(body()));

    expect(res.status).toBe(201);
    expect(saved.leads).toHaveLength(1);
  });
});

describe("required capture trade", () => {
  it.each([undefined, "", "unknown"])(
    "rejects selection %s before saving",
    async (tradeSelection) => {
      const res = await POST(post(body({ tradeSelection })));
      expect(res.status).toBe(400);
      expect(saved.leads).toHaveLength(0);
    },
  );
  it("requires the Other description", async () => {
    const res = await POST(
      post(body({ tradeSelection: "other", selfDescribedTrade: " " })),
    );
    expect(res.status).toBe(400);
    expect(saved.leads).toHaveLength(0);
  });
  it("saves the listed trade label and ignores hidden Other text", async () => {
    const res = await POST(
      post(
        body({ tradeSelection: "carpenter", selfDescribedTrade: "Old text" }),
      ),
    );
    expect(res.status).toBe(201);
    expect(saved.leads[0].selfDescribedTrade).toBe("Carpenter");
  });
});
