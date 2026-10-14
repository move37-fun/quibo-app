import { expect, it } from "vitest";
import { sanitizeEntryPoint, sanitizeSourcePage } from "./source";

it.each([
  ["/", "/"],
  ["/about?email=private@example.com#help", "/about"],
  [
    "/upload/private-token/questions?case=private#help",
    "/upload/[token]/questions",
  ],
  ["/upload/private-token", "/upload/[token]"],
  ["/upload/%71uestions/return", "/upload/[token]/return"],
  ["/estimate/private-token", "/estimate/[token]"],
  ["/connect/private-token", "/connect/[token]"],
  ["/connect/result", "/connect/result"],
  ["/dashboard/questions?case=private", "/dashboard/questions"],
  ["/admin/leads/private-id", "/admin/leads/[id]"],
  ["/electrician-tax-calculator/london", "/electrician-tax-calculator/[town]"],
  ["/future/private-token", "/[page]"],
  ["/upload/private-token/new-private-detail", "/upload/[token]/[page]"],
])("sanitizes %s without retaining private route data", (input, expected) => {
  expect(sanitizeSourcePage(input)).toBe(expected);
});

it.each([
  null,
  undefined,
  12,
  "https://example.com/upload/secret",
  "//example.com/secret",
  "/upload/%ZZ",
  "/about\\secret",
  "/about\nsecret",
  `/${"x".repeat(2048)}`,
])("drops malformed source input %s", (input) => {
  expect(sanitizeSourcePage(input)).toBeNull();
});

it("accepts future entry-point identifiers but drops URLs and unbounded text", () => {
  expect(sanitizeEntryPoint("future-help-card")).toBe("future-help-card");
  for (const value of [
    undefined,
    "/upload/secret",
    "Footer",
    "x".repeat(65),
    { footer: true },
  ]) {
    expect(sanitizeEntryPoint(value)).toBeNull();
  }
});
