import { describe, expect, it } from "vitest";
import { adCheckoutMode, canShowAdPage } from "./ad-page-access";

describe("paid ad deployment access", () => {
  it("allows local and staging test checkout", () => {
    expect(canShowAdPage("development", undefined, undefined)).toBe(true);
    expect(
      canShowAdPage("production", "https://staging.quibo.co.uk", undefined),
    ).toBe(true);
    expect(adCheckoutMode("production", "https://staging.quibo.co.uk")).toBe(
      "test",
    );
  });

  it("keeps production closed until the exact launch switch is on", () => {
    expect(canShowAdPage("production", "https://quibo.co.uk", undefined)).toBe(
      false,
    );
    expect(canShowAdPage("production", "https://quibo.co.uk", "false")).toBe(
      false,
    );
    expect(canShowAdPage("production", "https://quibo.co.uk", "true")).toBe(
      true,
    );
    expect(adCheckoutMode("production", "https://quibo.co.uk")).toBe("live");
  });

  it("never opens an unrecognized deployment", () => {
    expect(
      canShowAdPage("production", "https://quibo.co.uk.evil.example", "true"),
    ).toBe(false);
    expect(canShowAdPage("production", undefined, "true")).toBe(false);
    expect(adCheckoutMode("production", undefined)).toBeNull();
  });
});
