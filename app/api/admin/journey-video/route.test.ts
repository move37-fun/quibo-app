import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  save: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({ requireAdminApi: mocks.gate }));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: mocks.audit }));
vi.mock("@/lib/journey/video-store", () => ({ saveJourneyVideo: mocks.save }));

import { PUT } from "./route";

function request(body: unknown) {
  return new Request("http://localhost/api/admin/journey-video", {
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

it("denies non-admin writes before accessing settings", async () => {
  mocks.gate.mockResolvedValue({
    ok: false,
    response: new Response(null, { status: 403 }),
  });
  expect(
    (await PUT(request({ url: "https://youtu.be/4TYv2PhG89A" }))).status,
  ).toBe(403);
  expect(mocks.save).not.toHaveBeenCalled();
});

it.each([
  null,
  {},
  { url: "javascript:alert(1)" },
  { url: "https://evil.test/embed" },
])("rejects invalid settings %j", async (body) => {
  expect((await PUT(request(body))).status).toBe(400);
  expect(mocks.save).not.toHaveBeenCalled();
});

it("normalises a saved video and records its admin change", async () => {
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
    expect.objectContaining({
      action: "journey_video_updated",
      actor: { id: "admin", role: "admin" },
    }),
  );
});

it("reports a failed save instead of claiming the final video is configured", async () => {
  mocks.save.mockResolvedValue(false);
  expect(
    (await PUT(request({ url: "https://youtu.be/4TYv2PhG89A" }))).status,
  ).toBe(503);
  expect(mocks.audit).not.toHaveBeenCalled();
});
