import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  row: null as {
    declared_monthly_pay: unknown;
    waitlist_estimate_inputs?: unknown;
  } | null,
  error: null as { message: string } | null,
  client: true,
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () =>
    h.client
      ? {
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: h.row, error: h.error }),
              }),
            }),
          }),
        }
      : null,
}));

import {
  loadDeclaredMonthlyPay,
  loadWaitlistEstimateInputs,
} from "@/lib/estimate/store";

it("loads only valid saved waitlist refinements", async () => {
  h.client = true;
  h.error = null;
  h.row = {
    declared_monthly_pay: 3000,
    waitlist_estimate_inputs: { expenses: 8000, materials: 2000 },
  };
  expect(await loadWaitlistEstimateInputs("lead-1")).toEqual({
    expenses: 8000,
    materials: 2000,
  });
  h.row = {
    declared_monthly_pay: 3000,
    waitlist_estimate_inputs: { expenses: -1 },
  };
  expect(await loadWaitlistEstimateInputs("lead-1")).toBeNull();
});

describe("loadDeclaredMonthlyPay", () => {
  beforeEach(() => {
    h.row = { declared_monthly_pay: 3000 };
    h.error = null;
    h.client = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("reads a numeric column that arrives as a number", async () => {
    expect(await loadDeclaredMonthlyPay("lead-1")).toBe(3000);
  });

  it("reads a numeric column that arrives as a string", async () => {
    // PostgREST serialises `numeric` as a STRING to preserve precision, so the driver
    // and the column type decide which of these two a caller gets. Trusting the value
    // as a number would hand "3000" to the estimate as a string and produce NaN — a
    // page that renders "£NaN" to someone we invited by WhatsApp.
    h.row = { declared_monthly_pay: "3000.00" };
    expect(await loadDeclaredMonthlyPay("lead-1")).toBe(3000);
  });

  it("reports a missing figure as null, never as zero", async () => {
    // The form never asked. Zero would render as a confident £0 refund.
    for (const value of [null, undefined]) {
      h.row = { declared_monthly_pay: value };
      expect(await loadDeclaredMonthlyPay("lead-1")).toBeNull();
    }
    h.row = null;
    expect(await loadDeclaredMonthlyPay("lead-1")).toBeNull();
  });

  it("refuses a junk or non-positive stored value", async () => {
    // The one thing worse than no figure on this page is a wrong one — it is the
    // figure we advertised at this person.
    for (const value of ["not a number", 0, -500, ""]) {
      h.row = { declared_monthly_pay: value };
      expect(await loadDeclaredMonthlyPay("lead-1")).toBeNull();
    }
  });

  it("degrades to null when the read fails or Supabase is unconfigured", async () => {
    h.error = { message: "boom" };
    expect(await loadDeclaredMonthlyPay("lead-1")).toBeNull();

    h.error = null;
    h.client = false;
    expect(await loadDeclaredMonthlyPay("lead-1")).toBeNull();
  });
});
