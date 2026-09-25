import { afterEach, describe, expect, it, vi } from "vitest";

// robots() reads BASE_URL through readEnv at CALL time (not module scope), so a
// plain mock with mutable state is enough — no vi.resetModules() needed.
const state = vi.hoisted(() => ({
  baseUrl: undefined as string | undefined,
  waitlistOnly: false,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "BASE_URL"
      ? state.baseUrl
      : key === "WAITLIST_ONLY_MODE"
        ? String(state.waitlistOnly)
        : undefined,
}));

import robots from "./robots";

afterEach(() => {
  state.baseUrl = undefined;
  state.waitlistOnly = false;
});

describe("robots.txt — fail closed on anything but production", () => {
  it("advertises only the root waitlist page in production waitlist mode", () => {
    state.baseUrl = "https://quibo.co.uk";
    state.waitlistOnly = true;
    const result = robots();
    const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    expect(rule?.allow).toBe("/$");
    expect(rule?.disallow).toBe("/");
    expect(result.sitemap).toBe("https://quibo.co.uk/sitemap.xml");
  });

  it("allows crawling and advertises the sitemap on the production origin", () => {
    state.baseUrl = "https://quibo.co.uk";
    const result = robots();

    expect(result.sitemap).toBe("https://quibo.co.uk/sitemap.xml");
    const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    expect(rule?.allow).toBe("/");
    expect(rule?.disallow).toContain("/admin");
    expect(rule?.disallow).toContain("/dashboard");
  });

  it("disallows everything on staging, and advertises NO sitemap", () => {
    state.baseUrl = "https://staging.quibo.co.uk";
    const result = robots();

    expect(result.sitemap).toBeUndefined();
    const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    expect(rule?.disallow).toBe("/");
    expect(rule?.allow).toBeUndefined();
  });

  it("disallows everything when BASE_URL is unset — never allow by default", () => {
    state.baseUrl = undefined;
    const result = robots();

    expect(result.sitemap).toBeUndefined();
    const rule = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    expect(rule?.disallow).toBe("/");
  });
});
