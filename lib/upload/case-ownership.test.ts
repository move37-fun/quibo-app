/**
 * No standalone unit test file existed for the parser before this move (it was
 * exercised only indirectly, through `app/api/dashboard/answers/route.test.ts`'s
 * POST-body scenarios) — this is a fresh unit suite, not a literal move, but it
 * pins the same behaviour those integration tests already rely on.
 */
import { describe, expect, it } from "vitest";
import { parseCaseOwnership } from "./case-ownership";

describe("parseCaseOwnership", () => {
  it("accepts a valid session claim", () => {
    expect(parseCaseOwnership({ kind: "session", leadId: "lead-1" })).toEqual({
      kind: "session",
      leadId: "lead-1",
    });
  });

  it("rejects a session claim with an empty lead id", () => {
    expect(parseCaseOwnership({ kind: "session", leadId: "" })).toBeNull();
  });

  it("rejects a session claim with a non-string lead id", () => {
    expect(parseCaseOwnership({ kind: "session", leadId: 123 })).toBeNull();
  });

  it("accepts a valid token claim", () => {
    expect(parseCaseOwnership({ kind: "token", token: "tok-1" })).toEqual({
      kind: "token",
      token: "tok-1",
    });
  });

  // Load-bearing: a token claim carrying a leadId is exactly the attack shape
  // — the route must resolve the lead from the token alone, so the leadId
  // field must never survive parsing.
  it("drops a leadId sent alongside a token claim", () => {
    const parsed = parseCaseOwnership({
      kind: "token",
      token: "tok-1",
      leadId: "someone-elses-lead",
    });
    expect(parsed).toEqual({ kind: "token", token: "tok-1" });
    expect(parsed).not.toHaveProperty("leadId");
  });

  it("rejects a token claim with an empty token", () => {
    expect(parseCaseOwnership({ kind: "token", token: "" })).toBeNull();
  });

  it("rejects a token claim with a non-string token", () => {
    expect(parseCaseOwnership({ kind: "token", token: 42 })).toBeNull();
  });

  it("rejects an unknown kind", () => {
    expect(parseCaseOwnership({ kind: "bogus", leadId: "lead-1" })).toBeNull();
  });

  it("rejects a missing kind", () => {
    expect(parseCaseOwnership({ leadId: "lead-1" })).toBeNull();
  });

  it("rejects a non-object value", () => {
    expect(parseCaseOwnership("kind:session")).toBeNull();
    expect(parseCaseOwnership(42)).toBeNull();
    expect(parseCaseOwnership(null)).toBeNull();
    expect(parseCaseOwnership(undefined)).toBeNull();
  });
});
