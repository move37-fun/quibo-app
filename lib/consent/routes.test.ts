import { describe, expect, it } from "vitest";
import { isInternalRoute } from "./routes";

describe("isInternalRoute", () => {
  it("matches the internal roots and their descendants", () => {
    expect(isInternalRoute("/admin")).toBe(true);
    expect(isInternalRoute("/admin/")).toBe(true);
    expect(isInternalRoute("/admin/leads/abc-123")).toBe(true);
    expect(isInternalRoute("/login")).toBe(true);
    expect(isInternalRoute("/dashboard")).toBe(true);
    expect(isInternalRoute("/dashboard/anything")).toBe(true);
  });

  it("leaves public routes alone", () => {
    expect(isInternalRoute("/")).toBe(false);
    expect(isInternalRoute("/privacy")).toBe(false);
    expect(isInternalRoute("/cookie-policy")).toBe(false);
    // A public, token-gated customer route has a real data subject on it —
    // consent applies. (/connect is the bank-feed handoff, not document upload.)
    expect(isInternalRoute("/connect/tok123")).toBe(false);
  });

  // A bare startsWith() would match these and silently suppress the banner on a
  // public page, which is the compliance-shaped direction of this bug.
  it("does not match paths that merely share a prefix", () => {
    expect(isInternalRoute("/administrator")).toBe(false);
    expect(isInternalRoute("/admin-guide")).toBe(false);
    expect(isInternalRoute("/logins")).toBe(false);
  });

  it("is case-sensitive, like Next's own routing", () => {
    expect(isInternalRoute("/ADMIN")).toBe(false);
  });

  // Fails open to the banner: a missing pathname must not suppress consent.
  it("treats a falsy pathname as public", () => {
    expect(isInternalRoute("")).toBe(false);
  });
});
