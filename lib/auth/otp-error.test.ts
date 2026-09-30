/**
 * The property under test is that a RATE LIMIT, a MISSING ACCOUNT and a GENUINE
 * FAILURE get different copy — and that the missing-account case is read
 * differently on the two doors, because the same wire error means two different
 * things there.
 *
 * Both magic-link forms used to answer every error with "Check the address and
 * try again". On a 429 that is wrong in both halves: the address is fine, and
 * retrying cannot succeed until the hour rolls over. Measured on 17 Aug 2026 the
 * ceiling is 30 auth emails per hour per project, shared by /login and /signup,
 * and a 429 creates no auth.users row — so the person is left with no account,
 * no link, and advice that guarantees another failure.
 *
 * `otp_disabled` fell into the same trap one error along. /login pins
 * shouldCreateUser: false, so a brand-new address comes back 422 otp_disabled
 * and got told to check an address that was perfectly fine — the failure a new
 * Outlook user actually hit, reproduced against quibo-test on 18 Aug 2026.
 */

import { describe, expect, it } from "vitest";
import {
  GENERIC_SEND_FAILURE_MESSAGE,
  NO_ACCESS_MESSAGE,
  NO_ACCOUNT_MESSAGE,
  otpSendErrorMessage,
  RATE_LIMITED_MESSAGE,
  SIGNUP_UNAVAILABLE_MESSAGE,
} from "./otp-error";

// The common case: the sign-in door in an environment where /signup is lit.
const SIGNIN = { surface: "signin", canSignUp: true } as const;
const SIGNUP = { surface: "signup" } as const;

describe("otpSendErrorMessage", () => {
  it("names the rate limit on GoTrue's own error code", () => {
    expect(
      otpSendErrorMessage(
        {
          code: "over_email_send_rate_limit",
          status: 429,
          message: "email rate limit exceeded",
        },
        SIGNIN,
      ),
    ).toBe(RATE_LIMITED_MESSAGE);
  });

  it("treats any 429 as rate limiting, even an unfamiliar code", () => {
    // over_request_rate_limit (per-IP) and over_sms_send_rate_limit reach the
    // same forms. "Wait, then retry" is the correct advice for all of them, so
    // the status is trusted rather than enumerating every code GoTrue may add.
    expect(
      otpSendErrorMessage(
        { code: "over_request_rate_limit", status: 429 },
        SIGNIN,
      ),
    ).toBe(RATE_LIMITED_MESSAGE);
    expect(otpSendErrorMessage({ status: 429 }, SIGNIN)).toBe(
      RATE_LIMITED_MESSAGE,
    );
  });

  it("keeps the check-the-address copy for a real send failure", () => {
    // An invalid address IS the caller's to fix, so this path must survive —
    // replacing it wholesale would trade one piece of wrong advice for another.
    expect(
      otpSendErrorMessage(
        {
          code: "validation_failed",
          status: 400,
          message: "Unable to validate email address",
        },
        SIGNIN,
      ),
    ).toBe(GENERIC_SEND_FAILURE_MESSAGE);
  });

  it("does not blame the address when the SMTP provider fails", () => {
    expect(
      otpSendErrorMessage(
        {
          code: "unexpected_failure",
          status: 500,
          message: "451 Authentication failed: Maximum credits exceeded",
        },
        SIGNIN,
      ),
    ).toBe(
      "We couldn't send your email link right now. Please try again later.",
    );
  });

  it("does not mistake a 4xx that merely contains 429 for a rate limit", () => {
    // Guards against a substring/loose-equality regression on the status check.
    expect(otpSendErrorMessage({ status: 422 }, SIGNIN)).toBe(
      GENERIC_SEND_FAILURE_MESSAGE,
    );
  });

  it("falls back to the generic copy for an error carrying no code or status", () => {
    expect(otpSendErrorMessage({ message: "nope" }, SIGNIN)).toBe(
      GENERIC_SEND_FAILURE_MESSAGE,
    );
  });

  it("never blames the address in the rate-limit copy", () => {
    // The whole point of the fix. If someone rewords this message later, the
    // one thing it must not regain is "check the address".
    expect(RATE_LIMITED_MESSAGE.toLowerCase()).not.toContain("check the");
    expect(RATE_LIMITED_MESSAGE.toLowerCase()).toContain("address");
  });

  describe("otp_disabled — the no-account case", () => {
    // GoTrue's exact wire response for shouldCreateUser: false against an
    // address it has never seen, captured from quibo-test:
    //   422 {"error_code":"otp_disabled","msg":"Signups not allowed for otp"}
    const OTP_DISABLED = {
      code: "otp_disabled",
      status: 422,
      message: "Signups not allowed for otp",
    };

    it("points a new visitor at sign-up from the sign-in door", () => {
      expect(otpSendErrorMessage(OTP_DISABLED, SIGNIN)).toBe(
        NO_ACCOUNT_MESSAGE,
      );
    });

    it("never blames the address when the account simply does not exist", () => {
      // The regression that mattered: this used to return the generic copy, so
      // a first-time subbie was told to check an address that was already
      // correct, and to retry from a form that can never create an account.
      expect(otpSendErrorMessage(OTP_DISABLED, SIGNIN)).not.toBe(
        GENERIC_SEND_FAILURE_MESSAGE,
      );
      expect(NO_ACCOUNT_MESSAGE.toLowerCase()).not.toContain("check the");
    });

    it("asks for an invite instead where sign-up does not exist", () => {
      // Admin-only environment: CUSTOMER_DASHBOARD_ENABLED is off, /signup
      // 404s, and app/login/page.tsx hides its sign-up link — so the copy must
      // hide with it rather than send a colleague to a dead route.
      expect(
        otpSendErrorMessage(OTP_DISABLED, {
          surface: "signin",
          canSignUp: false,
        }),
      ).toBe(NO_ACCESS_MESSAGE);
      expect(NO_ACCESS_MESSAGE.toLowerCase()).not.toContain(
        "create an account",
      );
    });

    it("reads the same error as a misconfiguration on the sign-up door", () => {
      // /signup already sends shouldCreateUser: true, so otp_disabled there can
      // only mean the project itself has signups switched off. Telling that
      // person to go and create an account would be a loop.
      expect(otpSendErrorMessage(OTP_DISABLED, SIGNUP)).toBe(
        SIGNUP_UNAVAILABLE_MESSAGE,
      );
      expect(SIGNUP_UNAVAILABLE_MESSAGE.toLowerCase()).not.toContain(
        "create an account",
      );
    });

    it("still lets a rate limit win over the no-account branch", () => {
      // Ordering guard. A 429 is a property of the project, so it must not be
      // reported as "no account for that address" if both ever co-occur.
      expect(
        otpSendErrorMessage({ code: "otp_disabled", status: 429 }, SIGNIN),
      ).toBe(RATE_LIMITED_MESSAGE);
    });

    it("matches on the code, not the 422", () => {
      // The status is shared with unrelated validation failures, so keying on
      // it would hijack them — which is why the bare-422 test above still holds.
      expect(
        otpSendErrorMessage({ code: "otp_disabled", status: 400 }, SIGNIN),
      ).toBe(NO_ACCOUNT_MESSAGE);
    });
  });
});
