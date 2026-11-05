import { describe, expect, it } from "vitest";
import { canShowStagingAdPage } from "./staging-ad-page";

describe("staging ad page gate", () => {
  it("allows local development and the exact staging origin", () => {
    expect(canShowStagingAdPage("development", undefined)).toBe(true);
    expect(
      canShowStagingAdPage("production", "https://staging.quibo.co.uk"),
    ).toBe(true);
  });

  it.each([
    "https://quibo.co.uk",
    "https://staging.quibo.co.uk.evil.example",
    undefined,
  ])("rejects other production origins: %s", (baseUrl) => {
    expect(canShowStagingAdPage("production", baseUrl)).toBe(false);
  });
});
