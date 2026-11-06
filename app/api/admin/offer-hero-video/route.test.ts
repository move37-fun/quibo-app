import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  save: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({ requireAdminApi: mocks.gate }));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: mocks.audit }));
vi.mock("@/lib/marketing/offer-hero-video-store", () => ({
  saveOfferHeroVideo: mocks.save,
}));

import { PUT } from "./route";

function request(body: unknown) {
  return new Request("http://localhost/api/admin/offer-hero-video", {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockResolvedValue({
    ok: true,
    session: { profile: { id: "admin", role: "admin" } },
  });
  mocks.save.mockResolvedValue(true);
  mocks.audit.mockResolvedValue(true);
});

it("requires an admin before changing the video", async () => {
  mocks.gate.mockResolvedValue({
    ok: false,
    response: new Response(null, { status: 403 }),
  });
  expect((await PUT(request({ url: null }))).status).toBe(403);
  expect(mocks.save).not.toHaveBeenCalled();
});

it.each([
  {},
  { url: "javascript:alert(1)" },
  { url: "https://evil.test/embed" },
  { url: "https://onedrive.live.com/embed?resid=123" },
])("rejects an unsupported URL %j", async (body) => {
  expect((await PUT(request(body))).status).toBe(400);
  expect(mocks.save).not.toHaveBeenCalled();
});

it("saves a normalized YouTube URL", async () => {
  const response = await PUT(
    request({ url: "https://youtu.be/4TYv2PhG89A?si=tracking" }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    ok: true,
    url: "https://www.youtube.com/watch?v=4TYv2PhG89A",
  });
  expect(mocks.save).toHaveBeenCalledWith(
    "https://www.youtube.com/watch?v=4TYv2PhG89A",
    "admin",
  );
  expect(mocks.audit).toHaveBeenCalledWith(
    expect.objectContaining({ action: "offer_hero_video_updated" }),
  );
});

it("removes the video when an admin saves an empty setting", async () => {
  expect((await PUT(request({ url: null }))).status).toBe(200);
  expect(mocks.save).toHaveBeenCalledWith(null, "admin");
});

it("does not claim success when persistence fails", async () => {
  mocks.save.mockResolvedValue(false);
  expect(
    (await PUT(request({ url: "https://youtu.be/4TYv2PhG89A" }))).status,
  ).toBe(503);
  expect(mocks.audit).not.toHaveBeenCalled();
});
