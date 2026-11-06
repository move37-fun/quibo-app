import { describe, expect, it } from "vitest";
import { isCredentialBearingRoute, isInternalRoute } from "./routes";

describe("isInternalRoute", () => {
  it("matches the internal roots and their descendants", () => {
    expect(isInternalRoute("/admin")).toBe(true);
    expect(isInternalRoute("/admin/")).toBe(true);
    expect(isInternalRoute("/admin/leads/abc-123")).toBe(true);
    expect(isInternalRoute("/login")).toBe(true);
  });

  it("leaves public routes alone", () => {
    expect(isInternalRoute("/")).toBe(false);
    expect(isInternalRoute("/privacy")).toBe(false);
    expect(isInternalRoute("/cookie-policy")).toBe(false);
    // A public, token-gated customer route has a real data subject on it —
    // consent applies. (/connect is the bank-feed handoff, not document upload.)
    expect(isInternalRoute("/connect/tok123")).toBe(false);
    // /dashboard shipped as the CUSTOMER dashboard (Task 9) and came OUT of
    // CONSENT.INTERNAL_ROUTE_PREFIXES: it used to be here only because it was
    // a staff-only placeholder behind ADMIN_DASHBOARD_ENABLED. Suppressing
    // consent for a real customer is a UK GDPR gap, not a cosmetic default.
    expect(isInternalRoute("/dashboard")).toBe(false);
    expect(isInternalRoute("/dashboard/questions")).toBe(false);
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

/**
 * ⛔ FINDING 15, 10 Sep 2026: THE UPLOAD TOKEN WAS BEING SENT TO META.
 *
 * The Meta Pixel's PageView payload carries the full document URL, and
 * `/upload/<token>` IS the credential — a 90-day link that opens a subbie's
 * case. It was on neither suppression list, so every subbie who granted
 * analytics handed Meta a live credential to their own documents.
 * `/estimate/<token>` is deliberately the SAME token, and `/connect/<token>`
 * carries the bank-feed link token.
 */
describe("isCredentialBearingRoute", () => {
  it("keeps campaign tokens and paid session URLs away from the Pixel", () => {
    expect(isCredentialBearingRoute("/cis-refund-upfront/private-token")).toBe(
      true,
    );
    expect(
      isCredentialBearingRoute("/cis-refund-guided/private-token/checkout"),
    ).toBe(true);
    expect(
      isCredentialBearingRoute("/cis-refund-upfront/checkout/complete"),
    ).toBe(true);
    expect(isCredentialBearingRoute("/cis-refund-guided/thank-you")).toBe(true);
    expect(isCredentialBearingRoute("/cis-refund-upfront")).toBe(false);
    expect(isCredentialBearingRoute("/cis-refund-guided/checkout")).toBe(false);
  });
  it("matches every route whose path is itself a secret", () => {
    expect(isCredentialBearingRoute("/upload/tok_abcdef")).toBe(true);
    expect(isCredentialBearingRoute("/estimate/tok_abcdef")).toBe(true);
    expect(isCredentialBearingRoute("/connect/tok_abcdef")).toBe(true);
    expect(isCredentialBearingRoute("/go/opaque-message-link")).toBe(true);
    expect(isCredentialBearingRoute("/upload")).toBe(true);
    expect(
      isCredentialBearingRoute("/dev/upfront-payment-preview/tok_abcdef"),
    ).toBe(true);
    expect(
      isCredentialBearingRoute("/dev/guided-payment-preview/tok_abcdef"),
    ).toBe(true);
  });

  // The split of /upload/[token] into a CIS page and a bank page (14 Sep 2026)
  // added routes NESTED under the token, and nothing derives suppression from
  // the router: a new tokenised route is covered only because the prefix match
  // is segment-aware rather than exact. The token is still the whole path from
  // Meta's point of view, so a nested page leaks exactly as much as its parent.
  it("matches a page nested under a token, not just the token itself", () => {
    expect(isCredentialBearingRoute("/upload/tok-1/bank")).toBe(true);
    expect(isCredentialBearingRoute("/upload/tok-1/questions")).toBe(true);
  });

  // Same trap as isInternalRoute's, and the same direction of harm: a bare
  // startsWith would switch analytics off on a public marketing page.
  it("does not match paths that merely share a prefix", () => {
    expect(isCredentialBearingRoute("/uploads-guide")).toBe(false);
    expect(isCredentialBearingRoute("/estimates-explained")).toBe(false);
    expect(isCredentialBearingRoute("/connections")).toBe(false);
    expect(isCredentialBearingRoute("/going-public")).toBe(false);
  });

  // ⚠️ THE TWO LISTS ANSWER DIFFERENT QUESTIONS and must never be merged: the
  // internal one suppresses the BANNER too, which is right for staff and wrong
  // for a subbie, who is the data subject. A test on each side, so a future
  // "tidy-up" that folds them together fails here.
  it("does not claim the internal staff routes", () => {
    expect(isCredentialBearingRoute("/admin")).toBe(false);
    expect(isCredentialBearingRoute("/login")).toBe(false);
  });

  it("does not claim the public pages", () => {
    expect(isCredentialBearingRoute("/")).toBe(false);
    expect(isCredentialBearingRoute("/privacy")).toBe(false);
    expect(isCredentialBearingRoute("/plumber-tax-calculator")).toBe(false);
  });

  it("is case-sensitive, like Next's own routing", () => {
    expect(isCredentialBearingRoute("/UPLOAD/tok")).toBe(false);
  });

  // Fails open the same way its sibling does: analytics is not suppressed on a
  // pathname we cannot read, because that would be a silent measurement gap.
  it("treats a falsy pathname as ordinary", () => {
    expect(isCredentialBearingRoute("")).toBe(false);
    expect(isCredentialBearingRoute(null)).toBe(false);
    expect(isCredentialBearingRoute(undefined)).toBe(false);
  });
});
