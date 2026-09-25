import { describe, expect, it } from "vitest";
import {
  authorizationBillingState,
  priceForLead,
  validLaunchPrice,
} from "./waitlist-price";

describe("waitlist launch price", () => {
  it("rounds an odd-pence half price up and overrides a paid cohort", () => {
    expect(
      priceForLead("test-2", 500_000, { kind: "member", percent: 50 }, 9_901),
    ).toBe(4_951);
  });

  it.each([null, 0, -1, 9.5, Number.NaN])(
    "refuses an unset or invalid launch price %s",
    (price) => {
      expect(
        priceForLead("test-2", 500_000, { kind: "member", percent: 50 }, price),
      ).toBeNull();
    },
  );

  it("never falls back to a band when the membership read fails", () => {
    expect(
      priceForLead("test-2", 500_000, { kind: "error" }, 9_901),
    ).toBeNull();
  });

  it("keeps current band pricing for nonmembers", () => {
    expect(priceForLead("test-2", 500_000, { kind: "none" }, null)).toBe(9_900);
  });

  it("validates the launch price as integer pence", () => {
    expect(validLaunchPrice("9901")).toBe(9_901);
    expect(validLaunchPrice("£99.01")).toBeNull();
    expect(validLaunchPrice("9.9")).toBeNull();
    expect(validLaunchPrice(undefined)).toBeNull();
  });
});

describe("waitlist authorization billing state", () => {
  const member = { kind: "member", percent: 50 } as const;
  it("requires a half-price mandate even for a free historical cohort", () => {
    expect(
      authorizationBillingState("internal", member, 9_901, null, false),
    ).toBe("card_required");
    expect(
      authorizationBillingState("internal", member, 9_901, 9_900, true),
    ).toBe("card_required");
    expect(
      authorizationBillingState("internal", member, 9_901, 4_951, true),
    ).toBe("ready");
  });
  it("blocks authorization when membership or launch pricing cannot be read", () => {
    expect(
      authorizationBillingState("first-20-free", member, null, null, false),
    ).toBe("pricing_unavailable");
    expect(
      authorizationBillingState(
        "test-2",
        { kind: "error" },
        9_901,
        9_900,
        true,
      ),
    ).toBe("pricing_unavailable");
  });
  it("keeps existing nonmember free-cohort authorization", () => {
    expect(
      authorizationBillingState(
        "internal",
        { kind: "none" },
        null,
        null,
        false,
      ),
    ).toBe("ready");
  });
});
