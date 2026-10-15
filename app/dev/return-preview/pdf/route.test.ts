import { afterEach, expect, it, vi } from "vitest";

const render = vi.hoisted(() =>
  vi.fn(async () => new Uint8Array([37, 80, 68, 70])),
);
vi.mock("@/lib/pdf-rendering/render-pack", () => ({
  renderPreparedPack: render,
}));

import { GET } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
  render.mockClear();
});
it.each(["production", "test"])(
  "preview_profile_choice_is_dev_only: %s",
  async (environment) => {
    vi.stubEnv("NODE_ENV", environment);
    expect(
      (
        await GET(
          new Request(
            "http://localhost/dev/return-preview/pdf?profile=gotenberg-v1",
          ),
        )
      ).status,
    ).toBe(404);
    expect(render).not.toHaveBeenCalled();
  },
);
it("development_explicitly_selects_branded_profile", async () => {
  vi.stubEnv("NODE_ENV", "development");
  expect(
    (
      await GET(
        new Request(
          "http://localhost/dev/return-preview/pdf?profile=gotenberg-v1",
        ),
      )
    ).status,
  ).toBe(200);
  expect(render).toHaveBeenCalledWith(
    expect.objectContaining({ profile: "gotenberg-v1" }),
  );
});
