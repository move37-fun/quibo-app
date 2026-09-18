import { describe, expect, it } from "vitest";
import {
  AUTHORIZE_CODE_MAX_ATTEMPTS,
  AUTHORIZE_CODE_THROTTLE_MS,
  AUTHORIZE_CODE_TTL_MS,
} from "./authorize-code";

describe("authorise code config", () => {
  it("expires a code after ten minutes", () => {
    expect(AUTHORIZE_CODE_TTL_MS).toBe(10 * 60 * 1000);
  });

  it("burns a code after five wrong attempts", () => {
    expect(AUTHORIZE_CODE_MAX_ATTEMPTS).toBe(5);
  });

  it("throttles resends far below the code's own lifetime", () => {
    // A code that does not arrive is useless, so the resend window must not
    // approach the expiry the way the ten-minute link throttles do.
    expect(AUTHORIZE_CODE_THROTTLE_MS).toBe(60 * 1000);
    expect(AUTHORIZE_CODE_THROTTLE_MS).toBeLessThan(AUTHORIZE_CODE_TTL_MS);
  });
});
