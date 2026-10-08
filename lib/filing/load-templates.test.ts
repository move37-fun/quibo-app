import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assetFetch: vi.fn(async (_input: Request | string | URL) => new Response()),
}));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => ({
    env: { ASSETS: { fetch: mocks.assetFetch } },
  }),
}));
vi.mock("@/config/sa110-boxes", () => ({ SA110_BOXES_SIGNED_OFF: false }));

import { loadFilingTemplates } from "./load-templates";

beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("loads templates through Next static assets on loopback in development", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const localFetch = vi.fn(
    async (_input: Request | string | URL) =>
      new Response(new Uint8Array([37, 80, 68, 70])),
  );
  vi.stubGlobal("fetch", localFetch);

  const templates = await loadFilingTemplates(
    new Request("http://127.0.0.1:3029/api/upload/return-preview"),
  );
  expect(templates.sa100).toEqual(new Uint8Array([37, 80, 68, 70]));
  expect(templates.sa103s).toEqual(new Uint8Array([37, 80, 68, 70]));
  expect(localFetch).toHaveBeenCalledTimes(2);
  expect(String(localFetch.mock.calls[0]?.[0])).toBe(
    "http://127.0.0.1:3029/hmrc/SA100-2026.pdf",
  );
  expect(mocks.assetFetch).not.toHaveBeenCalled();
});

it("uses the Cloudflare ASSETS binding outside loopback development", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  mocks.assetFetch.mockImplementation(
    async () => new Response(new Uint8Array([37, 80, 68, 70])),
  );

  await loadFilingTemplates(
    new Request("https://quibo.co.uk/api/upload/return-preview"),
  );
  expect(mocks.assetFetch).toHaveBeenCalledTimes(2);
  expect(String(mocks.assetFetch.mock.calls[0]?.[0])).toBe(
    "https://quibo.co.uk/hmrc/SA100-2026.pdf",
  );
  expect(localFetch).not.toHaveBeenCalled();
});

it("loads templates from loopback when Next dev uses its wildcard bind address", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const localFetch = vi.fn(
    async (_input: Request | string | URL) =>
      new Response(new Uint8Array([37, 80, 68, 70])),
  );
  vi.stubGlobal("fetch", localFetch);
  mocks.assetFetch.mockResolvedValue(new Response(null, { status: 500 }));

  const templates = await loadFilingTemplates(
    new Request("http://0.0.0.0:3047/api/prepared-return?format=preflight"),
  );
  expect(templates.sa100).toEqual(new Uint8Array([37, 80, 68, 70]));
  expect(templates.sa103s).toEqual(new Uint8Array([37, 80, 68, 70]));
  expect(localFetch.mock.calls.map(([url]) => String(url))).toEqual([
    "http://127.0.0.1:3047/hmrc/SA100-2026.pdf",
    "http://127.0.0.1:3047/hmrc/SA103S-2026.pdf",
  ]);
  expect(mocks.assetFetch).not.toHaveBeenCalled();
});

it("keeps wildcard addresses on ASSETS in production", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  mocks.assetFetch.mockImplementation(
    async () => new Response(new Uint8Array([37, 80, 68, 70])),
  );
  await loadFilingTemplates(
    new Request("http://0.0.0.0:3047/api/prepared-return"),
  );
  expect(mocks.assetFetch).toHaveBeenCalledTimes(2);
  expect(localFetch).not.toHaveBeenCalled();
});

it("does not fetch an arbitrary host when a development request is not loopback", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const localFetch = vi.fn();
  vi.stubGlobal("fetch", localFetch);
  mocks.assetFetch.mockImplementation(
    async () => new Response(new Uint8Array([37, 80, 68, 70])),
  );

  await loadFilingTemplates(
    new Request("http://example.test/api/upload/return-preview"),
  );
  expect(mocks.assetFetch).toHaveBeenCalledTimes(2);
  expect(localFetch).not.toHaveBeenCalled();
});
