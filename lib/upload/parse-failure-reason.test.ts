import { describe, expect, it } from "vitest";
import { failureReasonFor } from "./parse-failure-reason";

describe("failureReasonFor", () => {
  it.each([
    ["missing_balances", "figures_missing"],
    ["balance_mismatch", "does_not_add_up"],
    ["declared_unreadable", "unreadable_pages"],
    ["invalid_response", "ai_response"],
    ["file_unavailable", "generic"],
    ["transport_failed", "generic"],
    ["unsupported_currency", "unsupported_currency"],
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

  it("identifies the exact amount-free transaction-row validation failure", () => {
    expect(
      failureReasonFor(
        "invalid_response",
        "transactions[0] had neither moneyIn nor moneyOut",
      ),
    ).toBe("payment_amount_missing");
    expect(
      failureReasonFor(
        "invalid_response",
        "transactions[18] had neither moneyIn nor moneyOut",
      ),
    ).toBe("payment_amount_missing");
  });

  it("keeps other AI failures generic and ignores untrusted detail on other codes", () => {
    expect(failureReasonFor("invalid_response", "malformed JSON")).toBe(
      "ai_response",
    );
    expect(
      failureReasonFor(
        "transport_failed",
        "transactions[0] had neither moneyIn nor moneyOut",
      ),
    ).toBe("generic");
    expect(
      failureReasonFor(
        "invalid_response",
        "transactions[0] had neither moneyIn nor moneyOut; account 12345678",
      ),
    ).toBe("ai_response");
  });
});
