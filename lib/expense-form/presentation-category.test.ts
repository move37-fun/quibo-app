import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { presentationCategoryFor } from "./presentation-category";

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

  it("shows food for individual work-payment review", () => {
    expect(
      presentationCategoryFor("travel_and_subsistence", group("TESCO STORES")),
    ).toBe("subsistence");
  });

  it("keeps a customer's Food or Travel choice for an otherwise ambiguous merchant", () => {
    const merchant = group("CORNER SHOP");
    expect(
      presentationCategoryFor("travel_and_subsistence", merchant, "food"),
    ).toBe("subsistence");
    expect(
      presentationCategoryFor(
        "travel_and_subsistence",
        merchant,
        "travel_and_accommodation",
      ),
    ).toBe("travel");
  });

  it("recognises accommodation, which is a question trigger rather than food", () => {
    expect(
      presentationCategoryFor("travel_and_subsistence", group("PREMIER INN")),
    ).toBe("accommodation");
  });

  it("groups genuine travel and parking for payment-by-payment review", () => {
    expect(
      presentationCategoryFor("travel_and_subsistence", group("NCP CAR PARK")),
    ).toBe("travel");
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
});

it("preserves food and accommodation guidance after choosing the combined travel category", () => {
  expect(
    presentationCategoryFor(
      "travel_and_subsistence",
      group("GREGGS PLC"),
      "travel_and_accommodation",
    ),
  ).toBe("subsistence");
  expect(
    presentationCategoryFor(
      "travel_and_subsistence",
      group("PREMIER INN"),
      "travel_and_accommodation",
    ),
  ).toBe("accommodation");
});
