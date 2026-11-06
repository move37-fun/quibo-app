import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// findAdoptableCases calls getServiceSupabase() internally (not injected), so mock
// the module to hand it a fake client per test — same pattern as
// lib/bank-statements/parsed-store.test.ts, lib/content/store.test.ts and
// lib/live-questions/store.test.ts.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: vi.fn() }));
const adAccess = vi.hoisted(() => vi.fn(async () => "allowed"));
vi.mock("@/lib/billing/ad-access", () => ({ requireAdPurchase: adAccess }));

import { getServiceSupabase } from "@/lib/supabase/server";
import { findAdoptableCases, maskName } from "./adopt";

const mockGetClient = vi.mocked(getServiceSupabase);

describe("maskName", () => {
  it("shows enough to recognise yourself and not enough to learn a stranger's name", () => {
    // The interstitial exists because leads.email is TYPED AT CAPTURE and never
    // verified: one typo'd address and a stranger sees someone else's case. The
    // mask does not prevent that — it makes clicking through a deliberate false
    // claim rather than a silent disclosure.
    // "Sutherland" is 10 letters: "S" plus 9 stars (one per remaining letter).
    expect(maskName("James Sutherland")).toBe("J**** S*********");
  });

  it("handles a single name", () => {
    expect(maskName("James")).toBe("J****");
  });

  it("leaves a single-letter part (an initial) unmasked", () => {
    // A lone initial has no remaining characters to mask, so the plain
    // first-letter-plus-stars rule comes through as just the letter. This is
    // deliberate, not incidental: one letter carries no identifying
    // information on its own, so there is nothing masking it further would
    // gain.
    expect(maskName("J Sutherland")).toBe("J S*********");
  });

  it("returns a neutral placeholder rather than throwing on an empty name", () => {
    expect(maskName("")).toBe("(no name on file)");
  });

  it("returns the neutral placeholder for a whitespace-only name", () => {
    // Same "never throw" contract as the empty string, reached via a different
    // input shape (e.g. a lead row saved with a name of a few stray spaces).
    expect(maskName("   ")).toBe("(no name on file)");
  });

  it("collapses multiple spaces between name parts", () => {
    // A lead row saved with extra internal whitespace (copy-paste, a form
    // quirk) must not produce an empty "word" that masks to nothing.
    expect(maskName("James   Sutherland")).toBe("J**** S*********");
  });
});

/**
 * Minimal fake covering the select->ilike chain findAdoptableCases uses.
 * `ilike` is the terminal call (mirrors the fakeClient pattern in
 * lib/bank-statements/parsed-store.test.ts), and its arguments are captured so
 * a test can assert the query is filtered on the trimmed/escaped email, never
 * the raw one.
 */
function fakeLeadsClient(
  result: { data: unknown; error: { message: string } | null },
  onIlike?: (column: string, pattern: string) => void,
): SupabaseClient {
  const chain: Record<string, unknown> = {
    select: () => chain,
    ilike: (column: string, pattern: string) => {
      onIlike?.(column, pattern);
      return Promise.resolve(result);
    },
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

describe("findAdoptableCases", () => {
  afterEach(() => {
    vi.resetAllMocks();
    adAccess.mockResolvedValue("allowed");
  });

  it("returns [] when Supabase is unconfigured (no service-role client)", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(findAdoptableCases("james@example.com")).resolves.toEqual([]);
  });

  it("returns [] for a whitespace-only email, without querying the database", async () => {
    // Guards the degenerate input rather than sending an empty ILIKE pattern
    // (which would otherwise match any row with an empty-string email).
    let called = false;
    mockGetClient.mockReturnValue(
      fakeLeadsClient({ data: [], error: null }, () => {
        called = true;
      }),
    );

    await expect(findAdoptableCases("   ")).resolves.toEqual([]);
    expect(called).toBe(false);
  });

  it("returns [] when the lead has no matching rows", async () => {
    mockGetClient.mockReturnValue(fakeLeadsClient({ data: [], error: null }));

    await expect(findAdoptableCases("james@example.com")).resolves.toEqual([]);
  });

  it("returns [] (never throws) when the query errors", async () => {
    mockGetClient.mockReturnValue(
      fakeLeadsClient({ data: null, error: { message: "JWT expired" } }),
    );

    await expect(findAdoptableCases("james@example.com")).resolves.toEqual([]);
  });

  it("maps matching rows to AdoptableCase, masking the name — the raw name never escapes", async () => {
    mockGetClient.mockReturnValue(
      fakeLeadsClient({
        data: [
          {
            id: "lead-1",
            tax_year: "2025/26",
            name: "James Sutherland",
            created_at: "2026-06-01T00:00:00.000Z",
          },
        ],
        error: null,
      }),
    );

    const cases = await findAdoptableCases("james@example.com");

    expect(cases).toEqual([
      {
        leadId: "lead-1",
        taxYear: "2025/26",
        // Absent from the row, so null — a lead captured before the region
        // question existed must not be given one.
        taxRegion: null,
        maskedName: "J**** S*********",
        capturedAt: "2026-06-01T00:00:00.000Z",
      },
    ]);
    // The raw name must not appear anywhere in the returned value.
    expect(JSON.stringify(cases)).not.toContain("James Sutherland");
  });

  it("hides an unpaid case from the signed-in dashboard", async () => {
    mockGetClient.mockReturnValue(
      fakeLeadsClient({
        data: [
          {
            id: "lead-unpaid",
            tax_year: "2025/26",
            name: "Alex",
            created_at: "2026-11-06",
          },
        ],
        error: null,
      }),
    );
    adAccess.mockResolvedValueOnce("payment_required");
    await expect(findAdoptableCases("alex@example.com")).resolves.toEqual([]);
  });

  it("carries a recognised region through, and nulls anything else", async () => {
    // `leads.tax_region` is free-form at the DB level, so the value is
    // VALIDATED rather than cast. An unrecognised string must read as "not
    // captured" — casting it would let a bogus region past
    // `isSupportedTaxRegion` and produce a figure on the wrong band table.
    mockGetClient.mockReturnValue(
      fakeLeadsClient({
        data: [
          {
            id: "lead-1",
            tax_year: "2025/26",
            tax_region: "scotland",
            name: "A B",
            created_at: "2026-06-01T00:00:00.000Z",
          },
          {
            id: "lead-2",
            tax_year: "2025/26",
            tax_region: "narnia",
            name: "C D",
            created_at: "2026-06-01T00:00:00.000Z",
          },
        ],
        error: null,
      }),
    );

    const cases = await findAdoptableCases("james@example.com");
    expect(cases[0]?.taxRegion).toBe("scotland");
    expect(cases[1]?.taxRegion).toBeNull();
  });

  it("case-folds and trims the verified email before querying, and escapes ILIKE wildcards", async () => {
    // leads.email is typed at capture and never normalised, so a stored row
    // may differ in case from the verified session address — this is the
    // "case-folded" half of the match. `%`/`_` are escaped so a verified
    // address that happens to contain either character (valid, if unusual,
    // in an email local part) can't widen the match into a wildcard scan of
    // other people's rows — mirrors escapeLikeTerm in lib/admin/search-query.ts.
    let seenColumn = "";
    let seenPattern = "";
    mockGetClient.mockReturnValue(
      fakeLeadsClient({ data: [], error: null }, (column, pattern) => {
        seenColumn = column;
        seenPattern = pattern;
      }),
    );

    await findAdoptableCases("  James%_Sutherland@Example.com  ");

    expect(seenColumn).toBe("email");
    expect(seenPattern).toBe("James\\%\\_Sutherland@Example.com");
  });

  it("strips `*` rather than escaping it, because PostgREST rewrites it to `%`", async () => {
    // ⚠️ THE NON-OBVIOUS HALF, and the one `escapeForIlike` originally missed.
    // PostgREST accepts `*` as a friendlier spelling of `%` and rewrites it BEFORE
    // Postgres sees the pattern, so `\*` is rewritten too and a backslash protects
    // nothing. Removing the character makes a value containing one match nothing
    // rather than everything. No email address contains `*`, so the cost is nil.
    let seenPattern = "";
    mockGetClient.mockReturnValue(
      fakeLeadsClient({ data: [], error: null }, (_column, pattern) => {
        seenPattern = pattern;
      }),
    );

    await findAdoptableCases("*@*.*");

    expect(seenPattern).toBe("@.");
    expect(seenPattern).not.toContain("*");
  });
});
