import { beforeEach, expect, it, vi } from "vitest";
import { demoSnapshot } from "@/app/dev/return-preview/fixture";

const state = vi.hoisted(() => ({
  profile: "gotenberg-v1",
  render: vi.fn(async () => new Uint8Array([37, 80, 68, 70])),
  stage: vi.fn(async () => "artifact"),
}));
vi.mock("@/config/pdf-rendering", () => ({
  newPreparationProfile: () => state.profile,
}));
vi.mock("@/lib/pdf-rendering/render-pack", () => ({
  renderPreparedPack: state.render,
}));
vi.mock("@/lib/filing/prepared-artifact-store", () => ({
  getPreparedArtifactStore: () => ({ stage: state.stage }),
}));

import { stageRevisionPdf } from "./pdf";

beforeEach(() => {
  state.profile = "gotenberg-v1";
  state.render.mockClear();
  state.stage.mockClear();
});
it("publication_records_profile_before_publish", async () => {
  expect(
    await stageRevisionPdf(
      "lead",
      demoSnapshot,
      { version: 1, filingStatus: "not_filed" },
      "digest",
    ),
  ).toBe("artifact");
  expect(state.stage).toHaveBeenCalledWith(
    expect.objectContaining({ renderingProfile: "gotenberg-v1" }),
  );
  expect(state.render).toHaveBeenCalledWith(
    expect.objectContaining({
      snapshot: demoSnapshot,
      profile: "gotenberg-v1",
      revision: { version: 1, filingStatus: "not_filed" },
    }),
  );
});
it("filed_revision_has_amendment_guidance_and_recorded_recovery_profile", async () => {
  state.profile = "legacy-v1";
  await stageRevisionPdf(
    "lead",
    demoSnapshot,
    { version: 2, filingStatus: "filed" },
    "digest",
    undefined,
    { originalArtifactId: "original", profile: "gotenberg-v1" },
  );
  expect(state.render).toHaveBeenCalledWith(
    expect.objectContaining({
      profile: "gotenberg-v1",
      revision: { version: 2, filingStatus: "filed" },
    }),
  );
  expect(state.stage).toHaveBeenCalledWith(
    expect.objectContaining({
      replacesArtifactId: "original",
      renderingProfile: "gotenberg-v1",
    }),
  );
});
it("render_failure_never_stages_an_artifact", async () => {
  state.render.mockRejectedValueOnce(new Error("renderer unavailable"));
  await expect(
    stageRevisionPdf(
      "lead",
      demoSnapshot,
      { version: 1, filingStatus: "not_filed" },
      "digest",
    ),
  ).rejects.toThrow();
  expect(state.stage).not.toHaveBeenCalled();
});
