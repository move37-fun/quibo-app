import { describe, expect, it } from "vitest";
import { failureReasonFor } from "./parse-failure-reason";

describe("failureReasonFor", () => {
  it.each([
    ["missing_balances", "figures_missing"],
    ["balance_mismatch", "does_not_add_up"],
    ["declared_unreadable", "unreadable_pages"],
    ["invalid_response", "wrong_document"],
    ["file_unavailable", "generic"],
    ["transport_failed", "generic"],
  ])("maps %s to %s", (code, expected) => {
    expect(failureReasonFor(code)).toBe(expected);
  });

  it("falls back to generic for null", () => {
    expect(failureReasonFor(null)).toBe("generic");
  });

  it("falls back to generic for a code nobody has seen before", () => {
    // ⛔ THE POINT OF THE WHOLE MODULE. A recon code added upstream reaches the
    // customer as the safe sentence, never as itself.
    expect(failureReasonFor("some_new_internal_code")).toBe("generic");
  });
});
