import { describe, expect, it } from "vitest";
import {
  assuranceLevelFrom,
  customerGateDecision,
  hasVerifiedFactor,
} from "./mfa-gate";

describe("hasVerifiedFactor", () => {
  it("is false with no factors at all", () => {
    expect(hasVerifiedFactor([])).toBe(false);
    expect(hasVerifiedFactor(undefined)).toBe(false);
    expect(hasVerifiedFactor(null)).toBe(false);
  });

  it("is true for a verified factor", () => {
    expect(hasVerifiedFactor([{ status: "verified" }])).toBe(true);
  });

  // THE LOCKOUT GUARD. A customer who opened the QR code and closed the tab
  // holds an unverified factor. Counting it as enrolled would challenge them
  // for a code no authenticator app is generating — locking them out of their
  // own tax return with no way back.
  it("ignores an unverified factor", () => {
    expect(hasVerifiedFactor([{ status: "unverified" }])).toBe(false);
  });

  it("is true when a verified factor sits alongside an unverified one", () => {
    expect(
      hasVerifiedFactor([{ status: "unverified" }, { status: "verified" }]),
    ).toBe(true);
  });
});

describe("assuranceLevelFrom", () => {
  it("reads aal2", () => {
    expect(assuranceLevelFrom("aal2")).toBe("aal2");
  });

  // Supabase's own rule: a JWT with no aal claim is aal1. Anything we do not
  // recognise degrades the same way, which fails safe — an unrecognised value
  // means an enrolled customer is challenged rather than waved through.
  it("treats a missing or unrecognised claim as aal1", () => {
    expect(assuranceLevelFrom(undefined)).toBe("aal1");
    expect(assuranceLevelFrom(null)).toBe("aal1");
    expect(assuranceLevelFrom("aal1")).toBe("aal1");
    expect(assuranceLevelFrom("aal3")).toBe("aal1");
    expect(assuranceLevelFrom(2)).toBe("aal1");
  });
});

describe("customerGateDecision", () => {
  it("allows an unenrolled customer when MFA is optional — today's behaviour", () => {
    expect(
      customerGateDecision({ enrolled: false, level: "aal1", required: false }),
    ).toBe("allow");
  });

  it("routes an unenrolled customer to enrolment when MFA is mandatory", () => {
    expect(
      customerGateDecision({ enrolled: false, level: "aal1", required: true }),
    ).toBe("enrol");
  });

  // THE LOAD-BEARING ROW. A verified factor is enforced whether or not MFA is
  // mandatory. Without this, "optional MFA" means the factor exists and
  // protects nothing — the exact failure the task note warned about.
  it("challenges an enrolled customer at aal1 even when MFA is optional", () => {
    expect(
      customerGateDecision({ enrolled: true, level: "aal1", required: false }),
    ).toBe("challenge");
  });

  it("challenges an enrolled customer at aal1 when MFA is mandatory", () => {
    expect(
      customerGateDecision({ enrolled: true, level: "aal1", required: true }),
    ).toBe("challenge");
  });

  it("allows an enrolled customer who has presented the second factor", () => {
    expect(
      customerGateDecision({ enrolled: true, level: "aal2", required: false }),
    ).toBe("allow");
    expect(
      customerGateDecision({ enrolled: true, level: "aal2", required: true }),
    ).toBe("allow");
  });

  // aal2 WITHOUT a factor is reachable, not hypothetical: enrol, reach aal2,
  // then unenrol. The session keeps the assurance level it earned while the
  // factor it earned it with is gone.
  //
  // So the level must not be read as evidence of a factor. Under mandatory MFA
  // that customer owes a new one — answering "allow" here would let them sit
  // indefinitely with no factor, which is the hole in mandatory mode.
  it("asks a customer who unenrolled mid-session to enrol again when mandatory", () => {
    expect(
      customerGateDecision({ enrolled: false, level: "aal2", required: true }),
    ).toBe("enrol");
  });

  it("allows a customer who unenrolled mid-session while MFA is optional", () => {
    expect(
      customerGateDecision({ enrolled: false, level: "aal2", required: false }),
    ).toBe("allow");
  });
});
