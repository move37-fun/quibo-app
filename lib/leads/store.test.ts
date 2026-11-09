import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { TAX_YEAR } from "@/config/tax-rates";
import { type Lead, memoryLeadStore, SupabaseLeadStore } from "./store";

/**
 * Covers ONE property: a rejection from the partial unique index
 * `leads_consent_evidence_ref_key` is reported as `duplicateEvidenceRef` with the
 * existing row's id, not as a generic failure.
 *
 * It is the mechanism the whole Facebook lead-form intake rests on — it is what turns
 * a retried n8n delivery into a no-op instead of a second WhatsApp message to a real
 * person — so it is asserted here rather than trusted from the caller's mocks alone.
 */

const lead: Lead = {
  product: "other",
  source: "meta_lead_ads",
  name: "Dave Plumber",
  mobile: "+447700900123",
  email: "dave@example.com",
  consent: true,
  consentAt: "2026-08-28T10:00:00.000Z",
  consentMethod: "meta_lead_form",
  consentEvidenceRef: "l:123",
  taxYear: TAX_YEAR,
};

/**
 * A distinct, dialable fixture for the mobileFor test below — deliberately NOT
 * an `07700 900xxx` number (Ofcom's range reserved for drama), which
 * `normalizeE164` rejects, and deliberately spaced/unnormalised, because
 * `mobileFor` hands back exactly what was captured raw.
 */
const MOBILE = "07412 345678";

type PgError = { code: string; message: string; details: string | null };

/**
 * Minimal stand-in for the atomic capture RPC and duplicate re-read
 * (`.select().eq().maybeSingle()`). Deliberately not a full client — a fuller fake
 * would only test itself.
 */
function fakeClient(
  insertError: PgError | null,
  existingId: string | null,
  onInsert?: (row: Record<string, unknown>) => void,
) {
  return {
    rpc: async (_name: string, args: Record<string, unknown>) => {
      onInsert?.(args);
      return { data: insertError ? null : "new-id", error: insertError };
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: existingId ? { id: existingId } : null,
            error: null,
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

const duplicate: PgError = {
  code: "23505",
  message:
    'duplicate key value violates unique constraint "leads_consent_evidence_ref_key"',
  details: "Key (consent_evidence_ref)=(l:123) already exists.",
};

describe("SupabaseLeadStore.save", () => {
  it("reports a repeat consent evidence ref with the existing row's id", async () => {
    const store = new SupabaseLeadStore(fakeClient(duplicate, "existing-id"));

    expect(await store.save(lead)).toMatchObject({
      ok: false,
      duplicateEvidenceRef: true,
      id: "existing-id",
    });
  });

  // No id rather than a wrong one: the caller refuses on this, and refusing is safe.
  it("omits the id when the existing row cannot be re-read", async () => {
    const store = new SupabaseLeadStore(fakeClient(duplicate, null));
    const result = await store.save(lead);

    expect(result.duplicateEvidenceRef).toBe(true);
    expect(result.id).toBeUndefined();
  });

  // A unique violation on some OTHER constraint is a genuine fault — mistaking it for
  // an already-seen consent event would silently drop a real lead.
  it("does not mistake another unique violation for a repeat consent event", async () => {
    const store = new SupabaseLeadStore(
      fakeClient(
        {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "leads_pkey"',
          details: null,
        },
        "existing-id",
      ),
    );
    const result = await store.save(lead);

    expect(result.ok).toBe(false);
    expect(result.duplicateEvidenceRef).toBeUndefined();
  });

  it("returns the new id on a clean insert", async () => {
    const store = new SupabaseLeadStore(fakeClient(null, null));

    expect(await store.save(lead)).toEqual({ ok: true, id: "new-id" });
  });

  it("passes the presentation marker to the atomic capture RPC separately from cohort", async () => {
    let captured: Record<string, unknown> | undefined;
    const store = new SupabaseLeadStore(
      fakeClient(null, null, (args) => {
        captured = args;
      }),
    );
    await store.save({ ...lead, marketingOffer: "when_ready_99" });
    expect(
      (captured?.["p_lead"] as Record<string, unknown>)?.marketing_offer,
    ).toBe("when_ready_99");
    expect(
      (captured?.["p_lead"] as Record<string, unknown>)?.cohort,
    ).toBeNull();
  });

  it("passes question answers to the atomic capture RPC without copying identity", async () => {
    let inserted: Record<string, unknown> = {};
    const store = new SupabaseLeadStore(
      fakeClient(null, null, (row) => {
        inserted = row;
      }),
    );

    await store.save({ ...lead, declaredMonthlyPay: 3000, expenses: 100 });

    expect(inserted.p_payload).toEqual({
      version: 1,
      entries: [
        expect.objectContaining({
          questionId: "capture.monthly_pay_net_cis",
          value: 3000,
        }),
        expect.objectContaining({
          questionId: "capture.expenses",
          value: 100,
        }),
      ],
    });
  });
});

describe("memoryLeadStore", () => {
  // Parity with the index above, so idempotency does not silently stop holding in
  // local dev — where the same retry would message the same person twice.
  it("reports a repeat consent evidence ref instead of inserting twice", async () => {
    const first = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:memory-1",
    });
    const second = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:memory-1",
    });

    expect(first.ok).toBe(true);
    expect(second).toMatchObject({
      ok: false,
      duplicateEvidenceRef: true,
      id: first.id,
    });
  });
});

/**
 * The return-link throttle (Stage 2 — "one lead per email"): covers both `LeadStore`
 * implementations, mirroring the pair above (`lastSignInLinkSentAt` /
 * `recordSignInLinkSent`) since Task 4 consumes the read and write on either backend.
 */
describe("SupabaseLeadStore return-link throttle", () => {
  /**
   * Stand-in for the `.select().eq().maybeSingle()` chain the read uses, and for the
   * `.update().eq()` chain the write uses. Deliberately minimal, like `fakeClient`
   * above — a fuller fake would only test itself.
   */
  function throttleClient(
    readResult: { data: unknown; error: PgError | null },
    updateError: PgError | null,
  ) {
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => readResult,
          }),
        }),
        update: () => ({
          eq: async () => ({ error: updateError }),
        }),
      }),
    } as unknown as SupabaseClient;
  }

  it("returns the stamp when one is stored", async () => {
    const store = new SupabaseLeadStore(
      throttleClient(
        {
          data: { last_return_link_sent_at: "2026-09-15T10:00:00.000Z" },
          error: null,
        },
        null,
      ),
    );

    expect(await store.lastReturnLinkSentAt("lead-1")).toBe(
      "2026-09-15T10:00:00.000Z",
    );
  });

  // NULL is the common case (never sent) and must read as "may send" — asserted
  // separately from the read-error case below, since both return null but for
  // different reasons and neither may be conflated with the other in a future edit.
  it("returns null when no stamp is stored yet", async () => {
    const store = new SupabaseLeadStore(
      throttleClient(
        { data: { last_return_link_sent_at: null }, error: null },
        null,
      ),
    );

    expect(await store.lastReturnLinkSentAt("lead-1")).toBeNull();
  });

  // A read error must PERMIT the send, not block a returning subbie over a transient
  // database fault — the same posture as lastSignInLinkSentAt.
  it("returns null (permits the send) on a read error", async () => {
    const store = new SupabaseLeadStore(
      throttleClient(
        { data: null, error: { code: "500", message: "boom", details: null } },
        null,
      ),
    );

    expect(await store.lastReturnLinkSentAt("lead-1")).toBeNull();
  });

  // The write is self-swallowing: by the time it runs the link has already gone out,
  // so a write failure must not throw and turn a delivered send into an error response.
  it("swallows a write failure instead of throwing", async () => {
    const store = new SupabaseLeadStore(
      throttleClient(
        { data: null, error: null },
        { code: "500", message: "boom", details: null },
      ),
    );

    await expect(store.recordReturnLinkSent("lead-1")).resolves.toBeUndefined();
  });
});

describe("memoryLeadStore return-link throttle", () => {
  it("reads null before any send is recorded, and the stamp after", async () => {
    const first = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:throttle-1",
    });
    const leadId = first.id as string;

    expect(await memoryLeadStore.lastReturnLinkSentAt(leadId)).toBeNull();

    await memoryLeadStore.recordReturnLinkSent(leadId);
    const stamp = await memoryLeadStore.lastReturnLinkSentAt(leadId);

    expect(stamp).not.toBeNull();
    expect(new Date(stamp as string).toString()).not.toBe("Invalid Date");
  });

  // The throttle stamp is kept in a private side map, not on the saved Lead itself
  // (see the comment on MemoryLeadStore's `returnLinkSentAt` field) — recording a
  // return-link send must never appear on the stored lead's own fields, which is what
  // `all()` exposes for test/dev inspection.
  it("does not add the stamp onto the stored lead", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:throttle-2",
    });
    const leadId = saved.id as string;

    await memoryLeadStore.recordReturnLinkSent(leadId);

    const stored = (
      memoryLeadStore as unknown as {
        all(): readonly Record<string, unknown>[];
      }
    )
      .all()
      .find((l) => l.id === leadId);
    expect(stored).not.toHaveProperty("lastReturnLinkSentAt");
    expect(stored).not.toHaveProperty("last_return_link_sent_at");
  });

  // Independent of the sign-in-link stamp: recording one must not affect the other,
  // matching the migration's reasoning for a separate column rather than a shared one.
  it("keeps the return-link stamp independent of the sign-in-link stamp", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:throttle-3",
    });
    const leadId = saved.id as string;

    await memoryLeadStore.recordSignInLinkSent(leadId);

    expect(await memoryLeadStore.lastReturnLinkSentAt(leadId)).toBeNull();
  });
});

/**
 * `findLeadByEmail` (Stage 2 — "one lead per email"): lets `POST /api/leads`
 * recognise a returning subbie instead of creating a second lead for them. Three
 * properties, each a real failure mode rather than a style preference — see
 * lib/leads/store.ts's interface doc comment for the full reasoning:
 *  - casing must be folded (only the cohort importer lower-cases on write);
 *  - `%`/`_` in a POSTed address must never widen an `ilike` match to someone else's
 *    lead, and `*` must be DROPPED rather than escaped, because PostgREST rewrites it
 *    into `%` before Postgres sees the pattern (this lookup is reachable by anyone who
 *    can POST an email);
 *  - duplicates already in live data must resolve deterministically, newest first;
 *  - `declared_monthly_pay` must be PARSED, since a `numeric` column arrives as a
 *    string or a number depending on driver and precision.
 */
type EmailLookupRow = {
  id: string;
  mobile: string | null;
  // `unknown`, mirroring the store: a `numeric` column is not a `number` at runtime,
  // and typing this fixture as one is precisely how the unparsed cast stayed invisible.
  declared_monthly_pay: unknown;
};

/**
 * Minimal stand-in for the `.select().ilike().order().limit().maybeSingle()` chain
 * `findLeadByEmail` uses, in the style of `fakeClient`/`throttleClient` above. `spy`,
 * when given, records the ilike pattern and the order/limit arguments so a test can
 * assert the query itself rather than only its result.
 */
function emailLookupClient(
  row: EmailLookupRow | null,
  error: PgError | null,
  spy?: {
    ilikePattern?: string;
    orderArgs?: unknown[];
    limitArg?: number;
    testFilter?: unknown;
  },
) {
  return {
    rpc: async () => ({ data: row?.declared_monthly_pay ?? null, error: null }),
    from: () => ({
      select: () => ({
        ilike: (_column: string, pattern: string) => {
          if (spy) spy.ilikePattern = pattern;
          return {
            eq: (column: string, value: unknown) => {
              if (column === "is_test" && spy) spy.testFilter = value;
              return {
                order: (...orderArgs: unknown[]) => {
                  if (spy) spy.orderArgs = orderArgs;
                  return {
                    limit: (limitArg: number) => {
                      if (spy) spy.limitArg = limitArg;
                      return {
                        maybeSingle: async () => ({ data: row, error }),
                      };
                    },
                  };
                },
              };
            },
          };
        },
      }),
    }),
  } as unknown as SupabaseClient;
}

describe("SupabaseLeadStore.findLeadByEmail", () => {
  it("excludes test cases before returning a contact destination", async () => {
    const spy: { testFilter?: unknown } = {};
    const store = new SupabaseLeadStore(emailLookupClient(null, null, spy));
    await store.findLeadByEmail("ai-test@example.invalid");
    expect(spy.testFilter).toBe(false);
  });
  // Only the cohort importer lower-cases; /api/leads and the lead-form path merely
  // trim, so stored casing is inconsistent by construction. `ilike` is what folds it.
  it("matches an address whose stored casing differs", async () => {
    const store = new SupabaseLeadStore(
      emailLookupClient(
        { id: "lead-1", mobile: "+447700900123", declared_monthly_pay: 2500 },
        null,
      ),
    );

    await expect(store.findLeadByEmail("Dave@Example.com")).resolves.toEqual({
      id: "lead-1",
      mobile: "+447700900123",
      declaredMonthlyPay: 2500,
    });
  });

  // An unescaped ilike pattern would let "%@example.com" match every row in the
  // table. The security-relevant assertion is the pattern actually sent, not just
  // the result, since a fake row could pass either way.
  it("escapes ilike metacharacters so a wildcard cannot widen the match", async () => {
    const spy: { ilikePattern?: string } = {};
    const store = new SupabaseLeadStore(emailLookupClient(null, null, spy));

    await store.findLeadByEmail("%@example.com");

    expect(spy.ilikePattern).toBe("\\%@example.com");
  });

  // ⚠️ `*` IS DROPPED, NOT ESCAPED, and that is the whole point of this test.
  // PostgREST rewrites `*` to `%` BEFORE Postgres sees the pattern, so `\*` would be
  // rewritten too; only removing it closes the hole. `looksLikeEmail` accepts `*`, so
  // `POST {email: "*@*.*"}` would otherwise become `ilike '%@%.%'` and, with
  // `order created_at desc limit 1`, resolve to the newest lead in the table — the
  // POSTer would learn a stranger's masked mobile and have that stranger's journey
  // link texted to them, and prefixing (`a*@*.*`, `b*@*.*`) would walk the whole table.
  //
  // ASSERTS THE PATTERN SENT, NOT THE RESULT: this fake resolves to null whatever it
  // is given, so a result-only assertion would pass against the unfixed code.
  it("strips `*`, which PostgREST would otherwise rewrite into a wildcard", async () => {
    const spy: { ilikePattern?: string } = {};
    const store = new SupabaseLeadStore(emailLookupClient(null, null, spy));

    await store.findLeadByEmail("*@*.*");

    // Not "\\*@\\*.\\*", and emphatically not "*@*.*": the characters are gone, so
    // the pattern matches the literal address "@." and therefore nothing.
    expect(spy.ilikePattern).toBe("@.");
    expect(spy.ilikePattern).not.toContain("*");
  });

  // Live data already has duplicates from the imported cohorts, so the query must be
  // deterministic: newest created_at, exactly one row.
  it("orders by created_at descending and takes exactly one row", async () => {
    const spy: { orderArgs?: unknown[]; limitArg?: number } = {};
    const store = new SupabaseLeadStore(
      emailLookupClient(
        { id: "lead-newest", mobile: null, declared_monthly_pay: null },
        null,
        spy,
      ),
    );

    await store.findLeadByEmail("dupe@example.com");

    expect(spy.orderArgs).toEqual(["created_at", { ascending: false }]);
    expect(spy.limitArg).toBe(1);
  });

  // PostgREST returns `numeric` as a STRING whenever the driver or the precision says
  // so, and the caller picks the estimate link over the upload link on
  // `typeof === "number"`. An unparsed cast therefore sends every returning subbie to
  // the upload page instead of their estimate: wrong, working, and silent.
  it("parses a string-valued declared_monthly_pay rather than trusting the cast", async () => {
    const store = new SupabaseLeadStore(
      emailLookupClient(
        { id: "lead-1", mobile: null, declared_monthly_pay: "2500.00" },
        null,
      ),
    );

    await expect(store.findLeadByEmail("dave@example.com")).resolves.toEqual({
      id: "lead-1",
      mobile: null,
      declaredMonthlyPay: 2500,
    });
  });

  // Null rather than NaN or a confident £0: the estimate page's rule, applied at the
  // one other place that reads this column.
  it("reports an unparsable or non-positive declared_monthly_pay as null", async () => {
    for (const raw of ["", "not a number", "0", "-100"]) {
      const store = new SupabaseLeadStore(
        emailLookupClient(
          { id: "lead-1", mobile: null, declared_monthly_pay: raw },
          null,
        ),
      );

      await expect(store.findLeadByEmail("dave@example.com")).resolves.toEqual({
        id: "lead-1",
        mobile: null,
        declaredMonthlyPay: null,
      });
    }
  });

  // A read failure routes the caller to the insert branch rather than refusing
  // capture — the opposite posture from emailFor and its siblings, deliberately:
  // creating a second lead on a transient fault is recoverable, losing the subbie
  // to a refusal is not.
  it("returns null on a query error, routing the caller to the insert branch", async () => {
    const store = new SupabaseLeadStore(
      emailLookupClient(null, { code: "500", message: "boom", details: null }),
    );

    await expect(store.findLeadByEmail("dave@example.com")).resolves.toBeNull();
  });

  it("returns null when nothing matches", async () => {
    const store = new SupabaseLeadStore(emailLookupClient(null, null));

    await expect(
      store.findLeadByEmail("nobody@example.com"),
    ).resolves.toBeNull();
  });
});

describe("memoryLeadStore.findLeadByEmail", () => {
  // Scoped, distinct addresses per test: memoryLeadStore is a shared module-level
  // singleton across this whole file, and the fixture `lead` above always carries
  // "dave@example.com" — reusing it here would collide with rows other describe
  // blocks have already saved into the same store.
  it("matches an address whose stored casing differs", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "findbyemail-casing@example.com",
      consentEvidenceRef: "l:findbyemail-casing",
    });

    await expect(
      memoryLeadStore.findLeadByEmail("FindByEmail-Casing@Example.com"),
    ).resolves.toMatchObject({ id: saved.id });
  });

  // No ilike pattern is involved here (a plain string comparison), but the property
  // that matters — a wildcard character must not widen the match — is asserted
  // directly rather than assumed from the implementation.
  it("does not let a wildcard in the address widen the match", async () => {
    await memoryLeadStore.save({
      ...lead,
      email: "findbyemail-wildcard@example.com",
      consentEvidenceRef: "l:findbyemail-wildcard",
    });

    await expect(
      memoryLeadStore.findLeadByEmail("%@example.com"),
    ).resolves.toBeNull();
  });

  it("returns the most recently captured lead when an address has duplicates", async () => {
    await memoryLeadStore.save({
      ...lead,
      email: "findbyemail-dupe@example.com",
      consentEvidenceRef: "l:findbyemail-dupe-1",
    });
    const newest = await memoryLeadStore.save({
      ...lead,
      email: "findbyemail-dupe@example.com",
      consentEvidenceRef: "l:findbyemail-dupe-2",
    });

    await expect(
      memoryLeadStore.findLeadByEmail("findbyemail-dupe@example.com"),
    ).resolves.toMatchObject({ id: newest.id });
  });

  it("returns null for an address nothing was captured under", async () => {
    await expect(
      memoryLeadStore.findLeadByEmail("findbyemail-nobody@example.com"),
    ).resolves.toBeNull();
  });
});

/**
 * `taxContextFor` (added in ad4a0ed for the token branch of
 * `POST /api/dashboard/authorize`) had no tests on either implementation
 * before this. Three properties, each a real failure mode:
 *  - the SELECT must name only `tax_year, tax_region` — the row also carries
 *    name, mobile, email and the consent record, and the token path must
 *    never read them just to resolve a tax context;
 *  - a stored region the app does not recognise must read as "not captured"
 *    (null), never be echoed back as though it were a real, signed-off
 *    region — the column is free-form text at the database level;
 *  - ⛔ a query error must return null, NEVER throw. The route turns null
 *    into a 404, so a throw would make a Supabase outage answer 500 for a
 *    REAL token and 404 for a bogus one, telling an attacker the token was
 *    real.
 */
type TaxContextRow = { tax_year: string | null; tax_region: string | null };

/**
 * Minimal stand-in for the `.select().eq().maybeSingle()` chain
 * `taxContextFor` uses. `spy`, when given, captures the exact string passed
 * to `.select()` so a test can assert the query itself, not just its result
 * — a fake row can pass either way, but only the captured argument proves
 * the column list. (This repo's fakes have discarded column names three
 * times already; capturing the argument is what stops a fourth.)
 */
function taxContextClient(
  row: TaxContextRow | null,
  error: PgError | null,
  spy?: { selectArg?: string },
) {
  return {
    from: () => ({
      select: (arg: string) => {
        if (spy) spy.selectArg = arg;
        return {
          eq: () => ({
            maybeSingle: async () => ({ data: row, error }),
          }),
        };
      },
    }),
  } as unknown as SupabaseClient;
}

describe("SupabaseLeadStore.taxContextFor", () => {
  it("selects ONLY tax_year and tax_region, never the whole row", async () => {
    const spy: { selectArg?: string } = {};
    const store = new SupabaseLeadStore(
      taxContextClient({ tax_year: "2025/26", tax_region: null }, null, spy),
    );

    await store.taxContextFor("lead-1");

    expect(spy.selectArg).toBe("tax_year, tax_region");
  });

  it("reports an unrecognised stored region as null, not the raw string", async () => {
    const store = new SupabaseLeadStore(
      taxContextClient({ tax_year: "2025/26", tax_region: "atlantis" }, null),
    );

    await expect(store.taxContextFor("lead-1")).resolves.toEqual({
      taxYear: "2025/26",
      taxRegion: null,
    });
  });

  it("returns null on a query error rather than throwing", async () => {
    const store = new SupabaseLeadStore(
      taxContextClient(null, { code: "500", message: "boom", details: null }),
    );

    await expect(store.taxContextFor("lead-1")).resolves.toBeNull();
  });

  it("returns null for an unknown lead id", async () => {
    const store = new SupabaseLeadStore(taxContextClient(null, null));

    await expect(store.taxContextFor("nope")).resolves.toBeNull();
  });
});

describe("memoryLeadStore.taxContextFor", () => {
  it("returns the stored year and region", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "taxcontext-ok@example.com",
      consentEvidenceRef: "l:taxcontext-ok",
      taxRegion: "rest_of_uk",
    });

    await expect(
      memoryLeadStore.taxContextFor(saved.id as string),
    ).resolves.toEqual({ taxYear: TAX_YEAR, taxRegion: "rest_of_uk" });
  });

  it("reports an unrecognised stored region as null, not the raw string", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "taxcontext-bad-region@example.com",
      consentEvidenceRef: "l:taxcontext-bad-region",
      taxRegion: "atlantis",
    });

    await expect(
      memoryLeadStore.taxContextFor(saved.id as string),
    ).resolves.toEqual({ taxYear: TAX_YEAR, taxRegion: null });
  });

  it("returns null for an unknown lead id", async () => {
    await expect(
      memoryLeadStore.taxContextFor("nonexistent-lead"),
    ).resolves.toBeNull();
  });
});

/**
 * The one-time authorise code (Stage 5a) on the real backend. `memoryLeadStore`
 * gets full coverage below; until now nothing exercised `SupabaseLeadStore`'s
 * side at all, the same gap `SupabaseLeadStore return-link throttle` and
 * `SupabaseLeadStore.taxContextFor` above already closed for their own methods.
 */
describe("SupabaseLeadStore authorise code", () => {
  /**
   * Stand-in for the read half both `authorizeCodeFor`/`mobileFor` and
   * `lastAuthorizeCodeSentAt` use (`.select().eq().maybeSingle()`) and the
   * plain write half `saveAuthorizeCode`/`burnAuthorizeCode`/
   * `recordAuthorizeCodeSent` use (`.update().eq()`, awaited directly rather
   * than chained further) — same shape as `throttleClient` above, kept as its
   * own copy because it is scoped to this block, not a shared shape another
   * block could start depending on by accident.
   */
  function authorizeClient(
    readResult: { data: unknown; error: PgError | null },
    updateError: PgError | null = null,
    spy?: { updateArg?: Record<string, unknown> },
  ) {
    return {
      from: () => ({
        select: () => {
          const query = {
            eq: () => query,
            maybeSingle: async () => readResult,
          };
          return query;
        },
        update: (arg: Record<string, unknown>) => {
          if (spy) spy.updateArg = arg;
          return { eq: async () => ({ error: updateError }) };
        },
      }),
    } as unknown as SupabaseClient;
  }

  it("reads the mobile back raw", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient({ data: { mobile: MOBILE }, error: null }),
    );

    expect(await store.mobileFor("lead-1")).toBe(MOBILE);
  });

  it("reads an outstanding code back", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient({
        data: {
          authorize_code_hash: "hash-1",
          authorize_code_expires_at: "2026-09-17T12:10:00.000Z",
          authorize_code_attempts: 2,
        },
        error: null,
      }),
    );

    await expect(store.authorizeCodeFor("lead-1")).resolves.toEqual({
      hash: "hash-1",
      expiresAt: "2026-09-17T12:10:00.000Z",
      attempts: 2,
    });
  });

  // No row yet: maybeSingle()'s `data` is null, and all three fields must read
  // as "no code" rather than throwing on the optional-chained access.
  it("reports no outstanding code as all-null, not a throw", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient({ data: null, error: null }),
    );

    await expect(store.authorizeCodeFor("lead-1")).resolves.toEqual({
      hash: null,
      expiresAt: null,
      attempts: null,
    });
  });

  // This is the credential-check read: a query error must refuse authorise
  // (null), never wave a subbie through on a database blip — the OPPOSITE
  // posture from the send-throttle read below.
  it("returns null on a read error rather than an all-null code", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient({
        data: null,
        error: { code: "500", message: "boom", details: null },
      }),
    );

    await expect(store.authorizeCodeFor("lead-1")).resolves.toBeNull();
  });

  it("saves a freshly minted code, resetting attempts to zero, and reports success", async () => {
    const spy: { updateArg?: Record<string, unknown> } = {};
    const store = new SupabaseLeadStore(
      authorizeClient({ data: null, error: null }, null, spy),
    );

    await expect(
      store.saveAuthorizeCode("lead-1", "hash-1", "2026-09-17T12:10:00.000Z"),
    ).resolves.toBe(true);

    expect(spy.updateArg).toEqual({
      authorize_code_hash: "hash-1",
      authorize_code_expires_at: "2026-09-17T12:10:00.000Z",
      authorize_code_attempts: 0,
    });
  });

  // The mint route refuses and never texts a code on this `false`, which is
  // what stops a database blip stranding the customer with a code that is
  // on file nowhere — see app/api/upload/authorize-code/route.ts.
  it("reports failure rather than throwing on a save error", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient(
        { data: null, error: null },
        { code: "500", message: "boom", details: null },
      ),
    );

    await expect(
      store.saveAuthorizeCode("lead-1", "hash-1", "2026-09-17T12:10:00.000Z"),
    ).resolves.toBe(false);
  });

  it("burns the code by nulling only the hash", async () => {
    const spy: { updateArg?: Record<string, unknown> } = {};
    const store = new SupabaseLeadStore(
      authorizeClient({ data: null, error: null }, null, spy),
    );

    await store.burnAuthorizeCode("lead-1");

    expect(spy.updateArg).toEqual({ authorize_code_hash: null });
  });

  it("swallows a burn failure instead of throwing", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient(
        { data: null, error: null },
        { code: "500", message: "boom", details: null },
      ),
    );

    await expect(store.burnAuthorizeCode("lead-1")).resolves.toBeUndefined();
  });

  it("returns the send-throttle stamp when one is stored", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient({
        data: { last_authorize_code_sent_at: "2026-09-15T10:00:00.000Z" },
        error: null,
      }),
    );

    expect(await store.lastAuthorizeCodeSentAt("lead-1")).toBe(
      "2026-09-15T10:00:00.000Z",
    );
  });

  // Opposite posture from authorizeCodeFor above: a read error here must
  // PERMIT a resend, not block a subbie waiting on their code.
  it("returns null (permits the send) on a throttle read error", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient({
        data: null,
        error: { code: "500", message: "boom", details: null },
      }),
    );

    expect(await store.lastAuthorizeCodeSentAt("lead-1")).toBeNull();
  });

  it("swallows a send-stamp write failure instead of throwing", async () => {
    const store = new SupabaseLeadStore(
      authorizeClient(
        { data: null, error: null },
        { code: "500", message: "boom", details: null },
      ),
    );

    await expect(
      store.recordAuthorizeCodeSent("lead-1"),
    ).resolves.toBeUndefined();
  });

  /**
   * `countAuthorizeCodeAttempt` chains a SECOND `.eq` (the optimistic-
   * concurrency match on the counter's current value) then `.select("id")`
   * rather than resolving after one `.eq` — a shape `authorizeClient` above
   * cannot reach, so it needs its own fake.
   */
  function countAttemptClient(
    updateResult: { data: unknown; error: PgError | null },
    spy?: {
      setValue?: number;
      idColumn?: string;
      idValue?: string;
      attemptsColumn?: string;
      matchValue?: number;
    },
  ) {
    return {
      from: () => ({
        update: (arg: { authorize_code_attempts: number }) => {
          if (spy) spy.setValue = arg.authorize_code_attempts;
          return {
            // Both chained `.eq` calls are captured by column AND value — a
            // fake that only reads the second `.eq`'s value (as this one
            // used to) would stay green if the first `.eq` filtered on the
            // wrong column, e.g. `.eq("id", leadId)` silently becoming
            // `.eq("lead_id", leadId)`. That passes here and in memory but
            // fails against the real `leads` table.
            eq: (idColumn: string, idValue: string) => {
              if (spy) {
                spy.idColumn = idColumn;
                spy.idValue = idValue;
              }
              return {
                eq: (attemptsColumn: string, matchValue: number) => {
                  if (spy) {
                    spy.attemptsColumn = attemptsColumn;
                    spy.matchValue = matchValue;
                  }
                  return { select: async () => updateResult };
                },
              };
            },
          };
        },
      }),
    } as unknown as SupabaseClient;
  }

  it("wins the race and reports true when a row is updated", async () => {
    const store = new SupabaseLeadStore(
      countAttemptClient({ data: [{ id: "lead-1" }], error: null }),
    );

    await expect(store.countAuthorizeCodeAttempt("lead-1", 0)).resolves.toBe(
      true,
    );
  });

  // The second `.eq` filters on the counter's CURRENT value matching what the
  // caller read — a racing request that read the same value updates zero rows
  // rather than double-counting, which is what stops a five-attempt limit
  // being brute-forced past.
  it("loses the race and reports false when no row matches", async () => {
    const store = new SupabaseLeadStore(
      countAttemptClient({ data: [], error: null }),
    );

    await expect(store.countAuthorizeCodeAttempt("lead-1", 0)).resolves.toBe(
      false,
    );
  });

  it("sets the counter to from + 1 and matches the row on from", async () => {
    const spy: {
      setValue?: number;
      idColumn?: string;
      idValue?: string;
      attemptsColumn?: string;
      matchValue?: number;
    } = {};
    const store = new SupabaseLeadStore(
      countAttemptClient({ data: [{ id: "lead-1" }], error: null }, spy),
    );

    await store.countAuthorizeCodeAttempt("lead-1", 3);

    expect(spy.setValue).toBe(4);
    // Column-name exactness: a filter on the wrong column compiles, passes
    // against the memory store, and only fails against the real database.
    expect(spy.idColumn).toBe("id");
    expect(spy.idValue).toBe("lead-1");
    expect(spy.attemptsColumn).toBe("authorize_code_attempts");
    expect(spy.matchValue).toBe(3);
  });

  it("reports false, not a throw, on an update error", async () => {
    const store = new SupabaseLeadStore(
      countAttemptClient({
        data: null,
        error: { code: "500", message: "boom", details: null },
      }),
    );

    await expect(store.countAuthorizeCodeAttempt("lead-1", 0)).resolves.toBe(
      false,
    );
  });
});

/**
 * The one-time authorise code (Stage 5a): `mobileFor` (narrow reader, like
 * `emailFor`), `authorizeCodeFor`/`saveAuthorizeCode`/`countAuthorizeCodeAttempt`/
 * `burnAuthorizeCode` (the credential lifecycle), and its own send throttle
 * (`lastAuthorizeCodeSentAt`/`recordAuthorizeCodeSent`), independent of the two
 * pre-existing throttles for the same reason those two are independent of each
 * other.
 */
describe("memoryLeadStore authorise code", () => {
  it("reads the mobile raw and reports no outstanding code by default", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "authorize-mobile@example.com",
      mobile: MOBILE,
      consentEvidenceRef: "l:authorize-mobile",
    });
    const leadId = saved.id as string;

    expect(await memoryLeadStore.mobileFor(leadId)).toBe(MOBILE);
    expect(await memoryLeadStore.authorizeCodeFor(leadId)).toEqual({
      hash: null,
      expiresAt: null,
      attempts: null,
    });
  });

  it("stores a freshly minted code with attempts reset to zero, and reports success", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "authorize-save@example.com",
      consentEvidenceRef: "l:authorize-save",
    });
    const leadId = saved.id as string;

    await expect(
      memoryLeadStore.saveAuthorizeCode(
        leadId,
        "hash-1",
        "2026-09-17T12:10:00.000Z",
      ),
    ).resolves.toBe(true);

    expect(await memoryLeadStore.authorizeCodeFor(leadId)).toEqual({
      hash: "hash-1",
      expiresAt: "2026-09-17T12:10:00.000Z",
      attempts: 0,
    });
  });

  it("minting a second code replaces the first and clears its attempts", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "authorize-remint@example.com",
      consentEvidenceRef: "l:authorize-remint",
    });
    const leadId = saved.id as string;

    await memoryLeadStore.saveAuthorizeCode(
      leadId,
      "hash-1",
      "2026-09-17T12:10:00.000Z",
    );
    await memoryLeadStore.countAuthorizeCodeAttempt(leadId, 0);
    await memoryLeadStore.saveAuthorizeCode(
      leadId,
      "hash-2",
      "2026-09-17T12:20:00.000Z",
    );

    expect(await memoryLeadStore.authorizeCodeFor(leadId)).toEqual({
      hash: "hash-2",
      expiresAt: "2026-09-17T12:20:00.000Z",
      attempts: 0,
    });
  });

  // Optimistic concurrency: the update only applies if the stored counter still
  // equals what the caller read. A racing request that read the same value must
  // lose, never double-count — a plain read-then-write is exactly how the
  // five-attempt limit gets brute-forced past.
  it("counts an attempt only if the counter still matches the caller's read", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "authorize-race@example.com",
      consentEvidenceRef: "l:authorize-race",
    });
    const leadId = saved.id as string;

    await memoryLeadStore.saveAuthorizeCode(
      leadId,
      "hash-1",
      "2026-09-17T12:10:00.000Z",
    );

    expect(await memoryLeadStore.countAuthorizeCodeAttempt(leadId, 0)).toBe(
      true,
    );
    // A racing request that also read 0 must lose, not double-count.
    expect(await memoryLeadStore.countAuthorizeCodeAttempt(leadId, 0)).toBe(
      false,
    );
    expect((await memoryLeadStore.authorizeCodeFor(leadId))?.attempts).toBe(1);
  });

  it("burns the code by nulling its hash but keeps the expiry readable", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "authorize-burn@example.com",
      consentEvidenceRef: "l:authorize-burn",
    });
    const leadId = saved.id as string;

    await memoryLeadStore.saveAuthorizeCode(
      leadId,
      "hash-1",
      "2026-09-17T12:10:00.000Z",
    );
    await memoryLeadStore.burnAuthorizeCode(leadId);

    const held = await memoryLeadStore.authorizeCodeFor(leadId);
    expect(held?.hash).toBeNull();
    expect(held?.expiresAt).toBe("2026-09-17T12:10:00.000Z");
  });

  it("stamps and reads its own send throttle, independent of the other two", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      email: "authorize-throttle@example.com",
      consentEvidenceRef: "l:authorize-throttle",
    });
    const leadId = saved.id as string;

    expect(await memoryLeadStore.lastAuthorizeCodeSentAt(leadId)).toBeNull();

    await memoryLeadStore.recordAuthorizeCodeSent(leadId);

    expect(
      await memoryLeadStore.lastAuthorizeCodeSentAt(leadId),
    ).not.toBeNull();
    // Independent columns: sending an authorise code must not touch either of
    // the two pre-existing throttle stamps.
    expect(await memoryLeadStore.lastReturnLinkSentAt(leadId)).toBeNull();
    expect(await memoryLeadStore.lastSignInLinkSentAt(leadId)).toBeNull();
  });
});
