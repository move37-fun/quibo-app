import { beforeEach, describe, expect, it, vi } from "vitest";
import { WHATSAPP_OPT_IN_STATEMENT } from "@/config/consent-statements";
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
}));

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    save: async (lead: Record<string, unknown>) => {
      saved.leads.push(lead);
      return { ok: true, id: "lead_1" };
    },
  }),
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
 * The WhatsApp opt-in is the subbie's own answer, so unlike consent_method it IS read
 * from the request body. Two things must still hold: the wording version is stamped from
 * config (a caller must not be able to claim it showed different copy), and an absent
 * field stays undefined rather than becoming false — "never asked" and "declined" are
 * different records, and only one of them stops a message.
 */
describe("POST /api/leads — the WhatsApp opt-in", () => {
  it("records a ticked opt-in with the wording version from config", async () => {
    const res = await POST(post(body({ whatsappOptIn: true })));
    expect(res.status).toBe(201);
    expect(saved.leads[0]).toMatchObject({
      whatsappOptIn: true,
      whatsappOptInStatementVersion: WHATSAPP_OPT_IN_STATEMENT.version,
    });
  });

  it("records a declined opt-in, and still captures the lead", async () => {
    // A "no" must never cost us the lead: the marketing consent is what gates capture.
    const res = await POST(post(body({ whatsappOptIn: false })));
    expect(res.status).toBe(201);
    expect(saved.leads[0]).toMatchObject({
      whatsappOptIn: false,
      whatsappOptInStatementVersion: WHATSAPP_OPT_IN_STATEMENT.version,
    });
  });

  it("leaves the opt-in undefined when the field is absent — never false", async () => {
    await POST(post(body()));
    expect(saved.leads[0].whatsappOptIn).toBeUndefined();
    expect(saved.leads[0].whatsappOptInStatementVersion).toBeUndefined();
  });

  it("ignores a non-boolean opt-in rather than coercing it", async () => {
    // "yes" is truthy; coercing it would manufacture a consent nobody gave.
    await POST(post(body({ whatsappOptIn: "yes" })));
    expect(saved.leads[0].whatsappOptIn).toBeUndefined();
  });

  it("ignores a client-supplied wording version", async () => {
    await POST(
      post(
        body({
          whatsappOptIn: true,
          whatsappOptInStatementVersion: "forged-v9",
        }),
      ),
    );
    expect(saved.leads[0]).toMatchObject({
      whatsappOptInStatementVersion: WHATSAPP_OPT_IN_STATEMENT.version,
    });
  });
});
