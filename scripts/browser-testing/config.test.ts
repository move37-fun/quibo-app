import { describe, expect, it } from "vitest";
import { testingTarget } from "./config.mjs";

describe("browser testing target boundary", () => {
  const vars = {
    SUPABASE_URL: "https://jrfyfzmvrepjnlefimwm.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_ANON_KEY: "test-anon-key",
  };

  it("allows the deployed staging origin and local development ports", () => {
    expect(testingTarget("https://staging.quibo.co.uk", vars).origin).toBe(
      "https://staging.quibo.co.uk",
    );
    expect(testingTarget("http://127.0.0.1:3100", vars).origin).toBe(
      "http://127.0.0.1:3100",
    );
  });

  it.each([
    "https://quibo.co.uk",
    "https://staging.quibo.co.uk.evil.test",
    "http://staging.quibo.co.uk",
    "https://staging.quibo.co.uk:444",
    "http://user:password@localhost:3000",
    "http://localhost:3000/auth/callback",
  ])("refuses an unapproved app origin: %s", (url) => {
    expect(() => testingTarget(url, vars)).toThrow();
  });

  it.each([
    "https://symmsokstcriudmhjdna.supabase.co",
    "https://jrfyfzmvrepjnlefimwm.supabase.co.evil.test",
    "https://evil.test/jrfyfzmvrepjnlefimwm",
  ])("refuses credentials for any other project: %s", (url) => {
    expect(() =>
      testingTarget("http://localhost:3000", { ...vars, SUPABASE_URL: url }),
    ).toThrow();
  });

  it("refuses missing credentials before browser or account creation", () => {
    expect(() =>
      testingTarget("http://localhost:3000", {
        ...vars,
        SUPABASE_SERVICE_ROLE_KEY: "",
      }),
    ).toThrow();
  });
});
