import { describe, expect, it } from "vitest";
import {
  checkAuthorizeCode,
  codeUsability,
  generateAuthorizeCode,
  hashAuthorizeCode,
} from "./authorize-code";

const NOW = Date.parse("2026-09-17T12:00:00.000Z");
const LATER = new Date(NOW + 5 * 60 * 1000).toISOString();
const EARLIER = new Date(NOW - 1000).toISOString();

describe("generateAuthorizeCode", () => {
  it("is always six digits", () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateAuthorizeCode()).toMatch(/^\d{6}$/);
    }
  });

  it("does not return the same code every time", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) seen.add(generateAuthorizeCode());
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("hashAuthorizeCode", () => {
  it("salts with the lead id, so one code hashes differently per lead", async () => {
    // Without the salt these are equal and the column is a rainbow lookup.
    const a = await hashAuthorizeCode("lead-a", "123456");
    const b = await hashAuthorizeCode("lead-b", "123456");
    expect(a).not.toBe(b);
  });

  it("is stable for the same lead and code", async () => {
    expect(await hashAuthorizeCode("lead-a", "123456")).toBe(
      await hashAuthorizeCode("lead-a", "123456"),
    );
  });

  it("is lowercase hex", async () => {
    expect(await hashAuthorizeCode("lead-a", "123456")).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });
});

describe("checkAuthorizeCode", () => {
  it("accepts the right hash before expiry", () => {
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: LATER, attempts: 0 },
        "abc",
        NOW,
      ),
    ).toEqual({ outcome: "ok" });
  });

  it("reports none when no code is outstanding", () => {
    expect(
      checkAuthorizeCode(
        { hash: null, expiresAt: null, attempts: null },
        "abc",
        NOW,
      ),
    ).toEqual({ outcome: "none" });
  });

  it("reports expired for the RIGHT hash past its expiry", () => {
    // Asymmetric on purpose: a correct code that is merely late must not read
    // as "wrong", or the customer is told to check digits that were correct.
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: EARLIER, attempts: 0 },
        "abc",
        NOW,
      ),
    ).toEqual({ outcome: "expired" });
  });

  it("reports expired for a WRONG hash past its expiry, without burning an attempt", () => {
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: EARLIER, attempts: 0 },
        "zzz",
        NOW,
      ),
    ).toEqual({ outcome: "expired" });
  });

  it("reports burned once the attempt limit is reached", () => {
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: LATER, attempts: 5 },
        "abc",
        NOW,
      ),
    ).toEqual({ outcome: "burned" });
  });

  it("counts down remaining attempts on a wrong code", () => {
    // MAX(5) - used(2) - this one = 2. Asymmetric on purpose: 2 differs from
    // the max and from the used count, so a mixed-up constant cannot pass.
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: LATER, attempts: 2 },
        "zzz",
        NOW,
      ),
    ).toEqual({ outcome: "wrong", attemptsRemaining: 2 });
  });

  it("treats a null attempt count as zero used", () => {
    expect(
      checkAuthorizeCode(
        { hash: "abc", expiresAt: LATER, attempts: null },
        "zzz",
        NOW,
      ),
    ).toEqual({ outcome: "wrong", attemptsRemaining: 4 });
  });
});

// Direct coverage for `codeUsability`, the pre-check the route runs BEFORE
// counting an attempt. `checkAuthorizeCode` now delegates its own
// none/expired/burned predicates to this function, but that delegation is
// only safe if `codeUsability` itself is proven correct in isolation —
// otherwise a wrong answer here would silently become a wrong answer there
// too, with no test noticing either.
describe("codeUsability", () => {
  it("returns none when no code is outstanding", () => {
    expect(
      codeUsability({ hash: null, expiresAt: LATER, attempts: 0 }, NOW),
    ).toBe("none");
  });

  it("returns expired past its expiry", () => {
    expect(
      codeUsability({ hash: "abc", expiresAt: EARLIER, attempts: 0 }, NOW),
    ).toBe("expired");
  });

  it("returns burned once the attempt limit is reached, even with a live hash and future expiry", () => {
    // The exact boundary a mutation to codeUsability's burned branch would
    // otherwise cross undetected: attempts AT the cap, hash still present,
    // expiry still in the future — nothing here is expired or missing, only
    // the attempt count disqualifies it.
    expect(
      codeUsability({ hash: "abc", expiresAt: LATER, attempts: 5 }, NOW),
    ).toBe("burned");
  });

  it("returns usable for a live code with attempts remaining", () => {
    expect(
      codeUsability({ hash: "abc", expiresAt: LATER, attempts: 4 }, NOW),
    ).toBe("usable");
  });
});
