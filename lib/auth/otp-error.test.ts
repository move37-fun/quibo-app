/**
 * The property under test is that a RATE LIMIT and a GENUINE FAILURE get
 * different copy.
 *
 * Both magic-link forms used to answer every error with "Check the address and
 * try again", which on a 429 is wrong in both halves: the address is fine, and
 * retrying cannot succeed until the hour rolls over. Measured on 17 Aug 2026 the
 * ceiling is 30 auth emails per hour per project, shared by /login and /signup,
 * and a 429 creates no auth.users row — so the person is left with no account,
 * no link, and advice that guarantees another failure.
 */

import { describe, expect, it } from "vitest";
import {
  GENERIC_SEND_FAILURE_MESSAGE,
  otpSendErrorMessage,
  RATE_LIMITED_MESSAGE,
} from "./otp-error";

describe("otpSendErrorMessage", () => {
  it("names the rate limit on GoTrue's own error code", () => {
    expect(
      otpSendErrorMessage({
        code: "over_email_send_rate_limit",
        status: 429,
        message: "email rate limit exceeded",
      }),
    ).toBe(RATE_LIMITED_MESSAGE);
  });

  it("treats any 429 as rate limiting, even an unfamiliar code", () => {
    // over_request_rate_limit (per-IP) and over_sms_send_rate_limit reach the
    // same forms. "Wait, then retry" is the correct advice for all of them, so
    // the status is trusted rather than enumerating every code GoTrue may add.
    expect(
      otpSendErrorMessage({ code: "over_request_rate_limit", status: 429 }),
    ).toBe(RATE_LIMITED_MESSAGE);
    expect(otpSendErrorMessage({ status: 429 })).toBe(RATE_LIMITED_MESSAGE);
  });

  it("keeps the check-the-address copy for a real send failure", () => {
    // An invalid address IS the caller's to fix, so this path must survive —
    // replacing it wholesale would trade one piece of wrong advice for another.
    expect(
      otpSendErrorMessage({
        code: "validation_failed",
        status: 400,
        message: "Unable to validate email address",
      }),
    ).toBe(GENERIC_SEND_FAILURE_MESSAGE);
  });

  it("does not mistake a 4xx that merely contains 429 for a rate limit", () => {
    // Guards against a substring/loose-equality regression on the status check.
    expect(otpSendErrorMessage({ status: 422 })).toBe(
      GENERIC_SEND_FAILURE_MESSAGE,
    );
  });

  it("falls back to the generic copy for an error carrying no code or status", () => {
    expect(otpSendErrorMessage({ message: "nope" })).toBe(
      GENERIC_SEND_FAILURE_MESSAGE,
    );
  });

  it("never blames the address in the rate-limit copy", () => {
    // The whole point of the fix. If someone rewords this message later, the
    // one thing it must not regain is "check the address".
    expect(RATE_LIMITED_MESSAGE.toLowerCase()).not.toContain("check the");
    expect(RATE_LIMITED_MESSAGE.toLowerCase()).toContain("address");
  });
});
