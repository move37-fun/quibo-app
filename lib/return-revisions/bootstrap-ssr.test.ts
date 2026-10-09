import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { demoSnapshot } from "@/app/dev/return-preview/fixture";

const state = vi.hoisted(() => ({ db: null as SupabaseClient | null }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => state.db,
}));

import { resolvePaidPurchase } from "./purchase";

it("bootstraps a legacy purchase within one memoized server render", async () => {
  let binding: string | null = null;
  let purchase: Record<string, unknown> | null = null;
  const cached = new Map<string, Response>();
  const authorization = {
    id: "authorization",
    lead_id: "lead",
    tax_year: "2025/26",
    tax_region: "rest_of_uk",
    box9: demoSnapshot.box9,
    box10: demoSnapshot.box10,
    box20: demoSnapshot.box20,
    box38: demoSnapshot.box38,
    box25: null,
    box24_1: null,
    calculation_breakdown: demoSnapshot.calculationBreakdown,
    answer_summary: [],
    authorised_at: "2026-10-09",
    seq: 1,
    prepared_artifact_id: "artifact",
  };
  // Next deduplicates GETs for an RSC render, but explicit signals opt out.
  const transport: typeof fetch = async (input, init) => {
    const url = String(input),
      method = init?.method ?? "GET";
    if (method === "GET" && !init?.signal && cached.has(url))
      return cached.get(url)?.clone() as Response;
    let response: Response;
    if (url.includes("/payments") && method === "PATCH") {
      binding = JSON.parse(String(init?.body)).return_authorization_id;
      response = new Response(null, { status: 204 });
    } else if (url.includes("/paid_return_purchases") && method === "POST") {
      purchase = { ...JSON.parse(String(init?.body)), id: "purchase" };
      response = new Response(null, { status: 201 });
    } else if (url.includes("/paid_return_purchases"))
      response = Response.json(purchase ? [purchase] : []);
    else if (url.includes("/return_authorizations"))
      response = Response.json([authorization]);
    else if (url.includes("select=return_authorization_id"))
      response = Response.json([{ return_authorization_id: binding }]);
    else if (url.includes("/payments"))
      response = Response.json([
        {
          id: "payment",
          lead_id: "lead",
          status: "succeeded",
          currency: "gbp",
          amount_pence: 9900,
          stripe_customer_id: "cus_demo",
        },
      ]);
    else throw new Error(`Unexpected test transport ${method}`);
    if (method === "GET" && !init?.signal) cached.set(url, response.clone());
    return response;
  };
  state.db = createClient("https://demo.supabase.co", "demo-key", {
    global: { fetch: transport },
    auth: { persistSession: false },
  });
  expect(await resolvePaidPurchase("lead", "2025/26")).toEqual({
    id: "purchase",
    leadId: "lead",
    taxYear: "2025/26",
    paymentId: "payment",
    originalAuthorizationId: "authorization",
  });
  expect(binding).toBe("authorization");
  expect(purchase).not.toBeNull();
});
