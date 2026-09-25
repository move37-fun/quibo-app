import type { MetadataRoute } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  baseUrl: undefined as string | undefined,
  paths: [] as string[],
  waitlistOnly: false,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => {
    if (key === "BASE_URL") return state.baseUrl;
    if (key === "WAITLIST_ONLY_MODE") return String(state.waitlistOnly);
    return undefined;
  },
}));

vi.mock("@/lib/content/sitemap", () => ({
  listSitemapPaths: async () => state.paths,
}));

afterEach(() => {
  state.baseUrl = undefined;
  state.paths = [];
  state.waitlistOnly = false;
  vi.resetModules();
});

async function sitemapOutput(): Promise<MetadataRoute.Sitemap> {
  const { default: sitemap } = await import("./sitemap");
  return sitemap();
}

describe("sitemap route", () => {
  it("lists only the waitlist homepage while production is closed", async () => {
    state.baseUrl = "https://quibo.co.uk";
    state.waitlistOnly = true;
    state.paths = ["/", "/electrician-tax-calculator"];
    expect(await sitemapOutput()).toEqual([{ url: "https://quibo.co.uk" }]);
  });

  it("returns empty array when BASE_URL is unset", async () => {
    const result = await sitemapOutput();
    expect(result).toEqual([]);
  });

  it("serves root path without trailing slash", async () => {
    state.baseUrl = "https://quibo.co.uk";
    state.paths = ["/"];

    const result = await sitemapOutput();

    expect(result).toEqual([{ url: "https://quibo.co.uk" }]);
  });

  it("serves nested paths with the origin", async () => {
    state.baseUrl = "https://quibo.co.uk";
    state.paths = [
      "/",
      "/electrician-tax-calculator",
      "/electrician-tax-calculator/newcastle",
    ];

    const result = await sitemapOutput();

    expect(result).toEqual([
      { url: "https://quibo.co.uk" },
      { url: "https://quibo.co.uk/electrician-tax-calculator" },
      { url: "https://quibo.co.uk/electrician-tax-calculator/newcastle" },
    ]);
  });

  it("normalises trailing slashes from BASE_URL", async () => {
    state.baseUrl = "https://quibo.co.uk/";
    state.paths = ["/", "/electrician-tax-calculator"];

    const result = await sitemapOutput();

    // Both root and nested paths should have no double slash, even when BASE_URL
    // is misconfigured with a trailing slash.
    expect(result).toEqual([
      { url: "https://quibo.co.uk" },
      { url: "https://quibo.co.uk/electrician-tax-calculator" },
    ]);
  });
});
