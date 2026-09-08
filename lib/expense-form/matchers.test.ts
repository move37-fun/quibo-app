import { describe, expect, it } from "vitest";
import { matchAccountancy, matchSubsistenceSuppression } from "./matchers";

describe("matchAccountancy", () => {
  // Why this matcher exists at all: our nine claim categories cannot tell an
  // accountant from a trade subscription — both are `professional_fees`. Without
  // it the fee gets the generic "were these for work?" card, and "All" OVER-CLAIMS
  // the personal Self Assessment element, which is not allowable.
  it("recognises an accountancy practice", () => {
    expect(matchAccountancy("ABLM ACCOUNTANTS")).toBe("accountan");
    expect(matchAccountancy("Smith & Co Bookkeeping")).toBe("bookkeep");
    expect(matchAccountancy("HILLIER CHARTERED ACCOUNTANCY")).toBe("accountan");
  });

  // ⚠️ IT ERRS TOWARD NOT MATCHING. A miss gives the generic split, which is
  // coarser but never wrong. A false positive asks an accountancy question about
  // something that is not an accountancy fee.
  it("declines a payroll department and other near misses", () => {
    expect(matchAccountancy("ACCOUNTS DEPT TRANSFER")).toBeNull();
    expect(matchAccountancy("ACCOUNT FEE")).toBeNull();
    expect(matchAccountancy("TRAVIS PERKINS")).toBeNull();
  });
});

describe("matchSubsistenceSuppression", () => {
  // Rich's reference code does `if (!g.customerRequestedClaim) continue` for
  // food_shopping, and §12 of the rules doc says the specimen's Tesco/Greggs/Subway
  // spending "must not automatically create a meals questionnaire". Without this
  // matcher a supermarket group categorised travel_and_subsistence gets a generic
  // "were these for work?" card, inviting a claim on groceries.
  it("suppresses supermarkets and everyday food outlets", () => {
    expect(matchSubsistenceSuppression("TESCO STORES 3411")).toBe("tesco");
    expect(matchSubsistenceSuppression("GREGGS PLC")).toBe("greggs");
    expect(matchSubsistenceSuppression("SUBWAY 41902")).toBe("subway");
    expect(matchSubsistenceSuppression("SAINSBURYS SMKT")).toBe("sainsbury");
  });

  // ⚠️ IT ERRS TOWARD SUPPRESSING — the opposite direction to matchAccountancy,
  // deliberately. Genuine travel meals on a confirmed overnight trip are reached
  // through the accommodation card's linked costs, never through a standalone
  // food card, so suppressing here costs nothing that route does not recover.
  it("leaves a builders' merchant and a hotel alone", () => {
    expect(matchSubsistenceSuppression("TRAVIS PERKINS 118")).toBeNull();
    expect(matchSubsistenceSuppression("PREMIER INN LEEDS")).toBeNull();
    expect(matchSubsistenceSuppression("SCREWFIX DIRECT")).toBeNull();
  });

  // NEVER_ALLOWABLE's own docblock warns that bare entries hit genuine suppliers.
  // The same discipline applies here: no bare "co-op", which is a housing
  // association and a funeral director as well as a grocer.
  it("does not match a merchant that merely contains a shop's name", () => {
    expect(matchSubsistenceSuppression("SUBWAY TILE SUPPLIES LTD")).toBeNull();
  });
});
