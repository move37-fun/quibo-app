import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { loadPrintAssets } from "./assets";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => ({ env: { ASSETS: { fetch: mocks.fetch } } }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  mocks.fetch.mockReset();
});
async function asset(input: Request | string | URL) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  return new Response(readFileSync(`public${url.pathname}`));
}
it("deployed_assets_are_checksum_verified_and_embedded", async () => {
  mocks.fetch.mockImplementation(asset);
  const assets = await loadPrintAssets(
    new Request("https://quibo.co.uk/return"),
    "gotenberg-v1",
  );
  expect(assets.fontDataUrl).toMatch(/^data:font\/ttf;base64,/);
  expect(assets.logoDataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
});
it("changed_recipe_asset_refuses", async () => {
  mocks.fetch.mockImplementation(async () => new Response("wrong asset"));
  await expect(
    loadPrintAssets(new Request("https://quibo.co.uk"), "gotenberg-v1"),
  ).rejects.toMatchObject({ code: "profile_mismatch" });
});
it("local_asset_loader_normalizes_next_bind_address", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn().mockImplementation(asset);
  vi.stubGlobal("fetch", fetch);
  await loadPrintAssets(
    new Request("http://0.0.0.0:3043/return"),
    "gotenberg-v1",
  );
  expect(new URL(fetch.mock.calls[0][0]).hostname).toBe("127.0.0.1");
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it("hanging_asset_fetch_has_deadline", async () => {
  vi.useFakeTimers();
  mocks.fetch.mockImplementation(() => new Promise<Response>(() => {}));
  const assertion = expect(
    loadPrintAssets(new Request("https://quibo.co.uk"), "gotenberg-v1"),
  ).rejects.toMatchObject({ code: "deadline" });
  await vi.advanceTimersByTimeAsync(10_001);
  await assertion;
  vi.useRealTimers();
});
