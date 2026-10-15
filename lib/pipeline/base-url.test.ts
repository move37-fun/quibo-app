import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  host: "localhost:3007",
  base: "https://quibo.co.uk",
  headers: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: h.headers }));
vi.mock("@/lib/env", () => ({ readEnv: () => h.base }));

import { getPipelineBaseUrl } from "./base-url";

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  h.base = "https://quibo.co.uk";
  h.headers.mockImplementation(async () => new Headers({ host: h.host }));
});
afterEach(() => vi.unstubAllEnvs());

describe("getPipelineBaseUrl", () => {
  it.each(["localhost:3007", "127.0.0.1:4102", "[::1]:5010"])(
    "uses the active local port %s",
    async (host) => {
      h.host = host;
      expect(await getPipelineBaseUrl()).toBe(`http://${host}`);
    },
  );
  it("keeps a captured local origin after request headers become unavailable", async () => {
    h.headers.mockRejectedValue(new Error("Request ended"));
    expect(await getPipelineBaseUrl("http://localhost:4102")).toBe(
      "http://localhost:4102",
    );
  });
  it.each(["production", "test"])(
    "keeps configured routing in %s",
    async (mode) => {
      vi.stubEnv("NODE_ENV", mode);
      expect(await getPipelineBaseUrl("http://localhost:4102")).toBe(h.base);
    },
  );
  it.each([
    "attacker.example:3002",
    "localhost.attacker.example:3002",
    "localhost:3002@attacker.example",
  ])(
    "never sends the pipeline token to a supplied non-local host %s",
    async (host) => {
      h.host = host;
      expect(await getPipelineBaseUrl()).toBe(h.base);
    },
  );
  it("falls back outside a request and trims the configured URL", async () => {
    h.base = "https://quibo.co.uk/";
    h.headers.mockRejectedValue(new Error("No request"));
    expect(await getPipelineBaseUrl()).toBe("https://quibo.co.uk");
  });
});
