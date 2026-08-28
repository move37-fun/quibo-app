import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// listSitemapPaths calls getServiceSupabase() internally (not injected), so the
// module is mocked to control "unconfigured" (null) vs a fake client per test.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: vi.fn() }));

import { getServiceSupabase } from "@/lib/supabase/server";
import { listSitemapPaths, MARKETING_PATHS } from "./sitemap";

const mockGetClient = vi.mocked(getServiceSupabase);

afterEach(() => {
  vi.resetAllMocks();
});

type QueryResult = { data: unknown; error: { message: string } | null };
type EqCall = { table: string; column: string; value: unknown };

// Same shape as the fake in store.test.ts (select→eq→order), plus a recorder for
// `eq` so a test can assert the publish filter was actually applied — that filter
// IS the invariant, so it needs asserting rather than assuming.
function fakeClient(
  results: Record<string, QueryResult>,
  eqCalls: EqCall[] = [],
): SupabaseClient {
  const chain = (table: string, result: QueryResult) => {
    const c: Record<string, unknown> = {
      select: () => c,
      eq: (column: string, value: unknown) => {
        eqCalls.push({ table, column, value });
        return c;
      },
      order: () => Promise.resolve(result),
    };
    return c;
  };
  return {
    from: (table: string) =>
      chain(table, results[table] ?? { data: null, error: null }),
  } as unknown as SupabaseClient;
}

const TWO_TRADES: QueryResult = {
  data: [{ id: "electrician" }, { id: "plumber" }],
  error: null,
};
const TWO_TOWNS: QueryResult = {
  data: [{ id: "newcastle" }, { id: "leeds" }],
  error: null,
};
const ERR: QueryResult = { data: null, error: { message: "JWT expired" } };

describe("listSitemapPaths", () => {
  it("emits marketing pages, canonical trades and the trade × town cross product", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ trades: TWO_TRADES, towns: TWO_TOWNS }),
    );
    const paths = await listSitemapPaths();

    expect(paths).toEqual([
      ...MARKETING_PATHS,
      "/electrician-tax-calculator",
      "/plumber-tax-calculator",
      "/electrician-tax-calculator/newcastle",
      "/electrician-tax-calculator/leeds",
      "/plumber-tax-calculator/newcastle",
      "/plumber-tax-calculator/leeds",
    ]);
  });

  it("filters BOTH tables on is_published — the gate the routes use", async () => {
    const eqCalls: EqCall[] = [];
    mockGetClient.mockReturnValue(
      fakeClient({ trades: TWO_TRADES, towns: TWO_TOWNS }, eqCalls),
    );
    await listSitemapPaths();

    expect(eqCalls).toEqual([
      { table: "trades", column: "is_published", value: true },
      { table: "towns", column: "is_published", value: true },
    ]);
  });

  it("emits no town paths when no town is published", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ trades: TWO_TRADES, towns: { data: [], error: null } }),
    );
    const paths = await listSitemapPaths();
    expect(paths.some((p) => p.split("/").length > 2)).toBe(false);
  });

  it("throws on a trades query error rather than returning a short list", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ trades: ERR, towns: TWO_TOWNS }),
    );
    await expect(listSitemapPaths()).rejects.toThrow(
      /sitemap trades fetch failed/,
    );
  });

  it("throws on a towns query error rather than returning canonical-only", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ trades: TWO_TRADES, towns: ERR }),
    );
    await expect(listSitemapPaths()).rejects.toThrow(
      /sitemap towns fetch failed/,
    );
  });

  it("falls back to the static trade list when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);
    const paths = await listSitemapPaths();
    expect(paths).toContain("/electrician-tax-calculator");
    expect(paths).toContain("/");
    expect(paths.some((p) => p.includes("/newcastle"))).toBe(false);
  });
});
