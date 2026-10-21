import { expect, it, vi } from "vitest";

const loadJourneyVideo = vi.hoisted(() => vi.fn());
vi.mock("@/lib/journey/video-store", () => ({ loadJourneyVideo }));

import { GET } from "./route";

it("does not disclose the video URL while the customer walkthrough is hidden", async () => {
  const response = await GET();

  expect(response.status).toBe(404);
  expect(await response.text()).toBe("");
  expect(loadJourneyVideo).not.toHaveBeenCalled();
});
