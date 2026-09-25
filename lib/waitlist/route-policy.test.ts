import { describe, expect, it } from "vitest";
import { routeDecision } from "./route-policy";

describe("production waitlist access policy", () => {
  it.each([
    ["/estimate/opaque-token", "GET", "redirect"],
    ["/upload/opaque-token", "GET", "redirect"],
    ["/upload/opaque-token/return", "GET", "redirect"],
    ["/dashboard", "GET", "redirect"],
    ["/calculator", "GET", "redirect"],
    ["/plumber-tax-calculator", "GET", "redirect"],
    ["/signup", "GET", "redirect"],
    ["/api/leads", "POST", "closed"],
    ["/api/leads/from-lead-form", "POST", "closed"],
    ["/api/upload/sign-in-link", "POST", "closed"],
    ["/api/dashboard/answers", "POST", "closed"],
    ["/upload/opaque-token", "POST", "closed"],
  ] as const)("closes %s %s", (path, method, expected) => {
    expect(routeDecision(path, method, true)).toBe(expected);
  });

  it.each([
    ["/", "GET"],
    ["/privacy", "GET"],
    ["/cookie-policy", "GET"],
    ["/admin", "GET"],
    ["/admin/leads", "GET"],
    ["/login", "GET"],
    ["/login/verify", "GET"],
    ["/auth/callback", "GET"],
    ["/auth/signout", "POST"],
    ["/api/admin/leads", "GET"],
    ["/api/waitlist", "POST"],
    ["/api/events", "POST"],
    ["/api/twilio/incoming", "POST"],
    ["/api/twilio/status", "POST"],
    ["/api/stripe/webhook", "POST"],
    ["/api/internal/statement-pipeline/step", "POST"],
    ["/api/bank-feed/callback", "GET"],
    ["/robots.txt", "GET"],
    ["/sitemap.xml", "GET"],
    ["/opengraph-image", "GET"],
    ["/brandmark.svg", "GET"],
    ["/_next/static/chunk.js", "GET"],
  ] as const)(
    "keeps %s %s reachable for its existing route guard",
    (path, method) => {
      expect(routeDecision(path, method, true)).toBe("pass");
    },
  );

  it("does not change any route on staging", () => {
    for (const path of [
      "/upload/opaque-token",
      "/dashboard",
      "/api/leads",
      "/calculator",
      "/plumber-tax-calculator",
    ]) {
      expect(routeDecision(path, "GET", false)).toBe("pass");
      expect(routeDecision(path, "POST", false)).toBe("pass");
    }
  });
});
