import { describe, expect, it } from "vitest";
import {
  CONSENT_METHODS,
  DEFAULT_CONSENT_METHOD,
  isConsentMethod,
} from "./consent-method";

describe("isConsentMethod", () => {
  it("accepts every method in the vocabulary", () => {
    for (const method of CONSENT_METHODS) {
      expect(isConsentMethod(method)).toBe(true);
    }
  });

  it("rejects unknown values", () => {
    expect(isConsentMethod("sms")).toBe(false);
    expect(isConsentMethod("")).toBe(false);
  });

  // Exact match only: a near-miss must fail loudly rather than be coerced into a
  // claim about someone's legal basis.
  it("does not trim or case-fold", () => {
    expect(isConsentMethod("Web_Form")).toBe(false);
    expect(isConsentMethod(" web_form")).toBe(false);
    expect(isConsentMethod("web_form ")).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(isConsentMethod(undefined)).toBe(false);
    expect(isConsentMethod(null)).toBe(false);
    expect(isConsentMethod(true)).toBe(false);
    expect(isConsentMethod(1)).toBe(false);
  });
});

describe("the vocabulary itself", () => {
  // The latest SQL CHECK in 20261013180000_ai_testing_foundations.sql lists exactly these.
  // If this fails, the migration and the app have drifted.
  it("matches the consent methods the CHECK constraint allows", () => {
    expect([...CONSENT_METHODS]).toEqual([
      "web_form",
      "meta_lead_form",
      "admin_test",
    ]);
  });

  it("defaults to the web capture path, matching the column default", () => {
    expect(DEFAULT_CONSENT_METHOD).toBe("web_form");
    expect(isConsentMethod(DEFAULT_CONSENT_METHOD)).toBe(true);
  });
});
