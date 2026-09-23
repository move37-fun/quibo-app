import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { isCashWithdrawal } from "./cash";

function group(
  merchantKey: string,
  exampleDescription = merchantKey,
): MerchantGroup {
  return { merchantKey, exampleDescription, lines: [], totalPence: 0 };
}

describe("isCashWithdrawal", () => {
  it("recognises the common withdrawal narratives", () => {
    expect(isCashWithdrawal(group("cash withdrawal barclays"))).toBe(true);
    expect(isCashWithdrawal(group("link atm withdrawal"))).toBe(true);
  });

  it("does not fire on merchants whose NAME contains cash", () => {
    // The NEVER_ALLOWABLE lesson, inherited: `includes("cash")` is blunt enough
    // to deny a real retailer, and a false positive here is pure friction.
    expect(isCashWithdrawal(group("cash converters"))).toBe(false);
    expect(isCashWithdrawal(group("cashflow solutions ltd"))).toBe(false);
  });

  it("is case-insensitive against the raw narrative", () => {
    expect(
      isCashWithdrawal(group("atm withdrawal", "ATM WITHDRAWAL HSBC")),
    ).toBe(true);
  });
});
