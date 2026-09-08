import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { isSuppressed, presentationCategoryFor } from "./presentation-category";

function group(exampleDescription: string): MerchantGroup {
  return {
    merchantKey: exampleDescription.toLowerCase(),
    exampleDescription,
    lines: [],
    totalPence: 10_000,
  };
}

describe("presentationCategoryFor", () => {
  it("maps the straightforward claim categories", () => {
    expect(presentationCategoryFor("materials", group("TRAVIS PERKINS"))).toBe(
      "tools_materials",
    );
    expect(
      presentationCategoryFor("tools_and_equipment", group("SCREWFIX")),
    ).toBe("tools_materials");
    expect(presentationCategoryFor("protective_clothing", group("ARCO"))).toBe(
      "clothing",
    );
    expect(
      presentationCategoryFor("phone_and_internet", group("VODAFONE")),
    ).toBe("phone");
    expect(presentationCategoryFor("motor_and_fuel", group("SHELL"))).toBe(
      "vehicle",
    );
  });

  // The over-claim guard: professional_fees splits on the narrative because our
  // nine categories cannot tell an accountant from a trade subscription, and
  // "all for work" on an accountant's fee over-claims the personal Self
  // Assessment element.
  it("splits professional fees on the narrative", () => {
    expect(
      presentationCategoryFor("professional_fees", group("ABLM ACCOUNTANTS")),
    ).toBe("accountancy");
    expect(
      presentationCategoryFor("professional_fees", group("GAS SAFE REGISTER")),
    ).toBe("other");
  });

  it("suppresses everyday food and shopping", () => {
    expect(
      presentationCategoryFor("travel_and_subsistence", group("TESCO STORES")),
    ).toBe("subsistence");
    expect(isSuppressed("subsistence")).toBe(true);
  });

  it("recognises accommodation, which is a question trigger rather than food", () => {
    expect(
      presentationCategoryFor("travel_and_subsistence", group("PREMIER INN")),
    ).toBe("accommodation");
  });

  it("sends genuine travel and parking to the generic card", () => {
    // Rich: "do not make a new questionnaire for each category". The rules doc's
    // per-category journey question belongs to the ANALYST's reference, not the
    // v3.3 customer flow — do not restore it.
    expect(
      presentationCategoryFor("travel_and_subsistence", group("NCP CAR PARK")),
    ).toBe("other");
    expect(presentationCategoryFor("other", group("SOMETHING ODD"))).toBe(
      "other",
    );
  });

  // use_of_home never becomes a card on this page — it has no merchant group and
  // is reached through "Anything else?" instead.
  it("never produces a card category for use of home", () => {
    expect(presentationCategoryFor("use_of_home", group("BRITISH GAS"))).toBe(
      "other",
    );
  });

  it("suppresses nothing else", () => {
    for (const p of [
      "tools_materials",
      "clothing",
      "phone",
      "vehicle",
      "accountancy",
      "accommodation",
      "other",
    ] as const) {
      expect(isSuppressed(p)).toBe(false);
    }
  });
});
