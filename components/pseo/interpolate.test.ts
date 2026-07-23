import { describe, expect, it } from "vitest";
import { interpolateTown } from "./interpolate";

describe("interpolateTown", () => {
  const template =
    "Electricians in {town} — claim back the CIS tax you overpaid";

  it("substitutes the town name on a town page", () => {
    expect(interpolateTown(template, "Newcastle")).toBe(
      "Electricians in Newcastle — claim back the CIS tax you overpaid",
    );
  });

  it("drops the ' in {town}' clause cleanly on the canonical page", () => {
    expect(interpolateTown(template)).toBe(
      "Electricians — claim back the CIS tax you overpaid",
    );
  });

  it("clears a bare {town} token with no 'in' on the canonical page", () => {
    expect(interpolateTown("{town} CIS refunds")).toBe("CIS refunds");
  });

  it("leaves a headline without a token untouched", () => {
    expect(interpolateTown("Plumbers — your CIS refund")).toBe(
      "Plumbers — your CIS refund",
    );
    expect(interpolateTown("Plumbers — your CIS refund", "Leeds")).toBe(
      "Plumbers — your CIS refund",
    );
  });
});
