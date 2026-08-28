import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// getTradeContent/getTownContent call getServiceSupabase() internally (not injected),
// so we mock the module to control "unconfigured" (null) vs a fake client per test.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: vi.fn() }));

import { getServiceSupabase } from "@/lib/supabase/server";
import {
  getTownContent,
  getTradeContent,
  listPublishedTowns,
  listPublishedTrades,
} from "./store";

const mockGetClient = vi.mocked(getServiceSupabase);

afterEach(() => {
  vi.resetAllMocks();
});

type QueryResult = { data: unknown; error: { message: string } | null };

// Minimal fake covering the two chain shapes the store uses: select→eq→maybeSingle
// (trades/towns) and select→(eq|or)→order (trade_expenses/trade_faqs). Every builder
// method returns the same chain; the terminals resolve the per-table result.
function fakeClient(results: Record<string, QueryResult>): SupabaseClient {
  const chain = (result: QueryResult) => {
    const c: Record<string, unknown> = {
      select: () => c,
      eq: () => c,
      or: () => c,
      order: () => Promise.resolve(result),
      maybeSingle: () => Promise.resolve(result),
    };
    return c;
  };
  return {
    from: (table: string) =>
      chain(results[table] ?? { data: null, error: null }),
  } as unknown as SupabaseClient;
}

const TRADE_ROW = {
  id: "electrician",
  display_name: "electrician",
  display_plural: "electricians",
  hero_headline: "Electricians — claim back the CIS tax you overpaid",
  hero_subhead: "20% gets knocked off your pay before you see it.",
  intro_body: null,
  is_published: true,
};

const TOWN_ROW = {
  id: "newcastle",
  display_name: "Newcastle",
  is_published: true,
  local_intro: "Newcastle's build-out along the Quayside keeps subbies busy.",
  region: {
    display_name: "North East",
    local_block: null,
    local_stat_1: null,
    local_stat_2: null,
  },
};

const ERR: QueryResult = { data: null, error: { message: "JWT expired" } };

describe("getTradeContent — infra error vs not-found", () => {
  it("throws when the trades query returns an error (401/infra → 500)", async () => {
    mockGetClient.mockReturnValue(fakeClient({ trades: ERR }));
    await expect(getTradeContent("electrician-tax-calculator")).rejects.toThrow(
      /trades fetch failed/,
    );
  });

  it("throws when the trade_expenses sub-fetch errors", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({
        trades: { data: TRADE_ROW, error: null },
        trade_expenses: ERR,
        trade_faqs: { data: [], error: null },
      }),
    );
    await expect(getTradeContent("electrician-tax-calculator")).rejects.toThrow(
      /trade_expenses fetch failed/,
    );
  });

  it("throws when the trade_faqs sub-fetch errors", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({
        trades: { data: TRADE_ROW, error: null },
        trade_expenses: { data: [], error: null },
        trade_faqs: ERR,
      }),
    );
    await expect(getTradeContent("electrician-tax-calculator")).rejects.toThrow(
      /trade_faqs fetch failed/,
    );
  });

  it("returns null (→ 404) when the trade row is genuinely absent, no throw", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ trades: { data: null, error: null } }),
    );
    await expect(
      getTradeContent("electrician-tax-calculator"),
    ).resolves.toBeNull();
  });

  it("returns config-fallback content when Supabase is unconfigured (local dev)", async () => {
    mockGetClient.mockReturnValue(null);
    const content = await getTradeContent("electrician-tax-calculator");
    expect(content).not.toBeNull();
    expect(content?.isPublished).toBe(true);
    expect(content?.trade.id).toBe("electrician");
  });

  it("returns null for a malformed slug without touching the client", async () => {
    mockGetClient.mockReturnValue(null);
    await expect(getTradeContent("not-a-calculator")).resolves.toBeNull();
  });
});

describe("getTownContent — infra error vs not-found", () => {
  it("throws when the towns query returns an error", async () => {
    mockGetClient.mockReturnValue(fakeClient({ towns: ERR }));
    await expect(getTownContent("newcastle")).rejects.toThrow(
      /towns fetch failed/,
    );
  });

  it("returns null (→ 404) when the town is genuinely absent, no throw", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ towns: { data: null, error: null } }),
    );
    await expect(getTownContent("newcastle")).resolves.toBeNull();
  });

  it("returns null when Supabase is unconfigured (no config fallback for towns)", async () => {
    mockGetClient.mockReturnValue(null);
    await expect(getTownContent("newcastle")).resolves.toBeNull();
  });

  it("resolves town + region on a valid row", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ towns: { data: TOWN_ROW, error: null } }),
    );
    const town = await getTownContent("newcastle");
    expect(town?.displayName).toBe("Newcastle");
    expect(town?.region.displayName).toBe("North East");
  });

  it("carries the town's own intro copy through to the page model", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ towns: { data: TOWN_ROW, error: null } }),
    );
    const town = await getTownContent("newcastle");
    expect(town?.localIntro).toBe(
      "Newcastle's build-out along the Quayside keeps subbies busy.",
    );
  });
});

describe("listPublishedTowns — internal-link source", () => {
  const ROWS = [
    {
      id: "sunderland",
      display_name: "Sunderland",
      is_priority: false,
      region_id: "north-east",
      region: { display_name: "the North East" },
    },
    {
      id: "newcastle",
      display_name: "Newcastle",
      is_priority: true,
      region_id: "north-east",
      region: { display_name: "the North East" },
    },
    {
      id: "leeds",
      display_name: "Leeds",
      is_priority: true,
      region_id: "yorkshire-humber",
      region: { display_name: "Yorkshire and the Humber" },
    },
  ];

  it("orders by region, then priority, then name", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ towns: { data: ROWS, error: null } }),
    );
    const towns = await listPublishedTowns();
    expect(towns.map((t) => t.id)).toEqual([
      "newcastle",
      "sunderland",
      "leeds",
    ]);
    expect(towns[0].regionDisplayName).toBe("the North East");
  });

  it("skips a town whose region row is missing rather than labelling it undefined", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({
        towns: {
          data: [{ ...ROWS[1], region: null }, ROWS[2]],
          error: null,
        },
      }),
    );
    const towns = await listPublishedTowns();
    expect(towns.map((t) => t.id)).toEqual(["leeds"]);
  });

  it("throws on a query error rather than silently dropping every link", async () => {
    mockGetClient.mockReturnValue(fakeClient({ towns: ERR }));
    await expect(listPublishedTowns()).rejects.toThrow(
      /towns list fetch failed/,
    );
  });

  it("returns an empty list when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);
    await expect(listPublishedTowns()).resolves.toEqual([]);
  });
});

/**
 * The cross-trade link source. The point of reading `trades` rather than the
 * static TRADES config is that publish state lives ONLY in Supabase, and the
 * town route 404s on it — so a config-sourced link can point at a 404 while
 * looking perfectly valid. Same discipline as lib/content/sitemap.ts.
 */
describe("listPublishedTrades — cross-trade link source", () => {
  const ROWS = [
    { id: "plumber", display_plural: "plumbers" },
    { id: "electrician", display_plural: "electricians" },
  ];

  it("derives each slug through slugForTradeId rather than trusting the config", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({ trades: { data: ROWS, error: null } }),
    );
    const trades = await listPublishedTrades();
    expect(trades).toEqual([
      {
        id: "plumber",
        slug: "plumber-tax-calculator",
        plural: "plumbers",
      },
      {
        id: "electrician",
        slug: "electrician-tax-calculator",
        plural: "electricians",
      },
    ]);
  });

  it("throws on a query error rather than silently dropping every link", async () => {
    mockGetClient.mockReturnValue(fakeClient({ trades: ERR }));
    await expect(listPublishedTrades()).rejects.toThrow(
      /trades list fetch failed/,
    );
  });

  it("returns an empty list when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);
    await expect(listPublishedTrades()).resolves.toEqual([]);
  });
});
