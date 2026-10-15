import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => state.client,
}));

import { loadJourneyVideo, saveJourneyVideo } from "./video-store";

beforeEach(() => {
  state.client = null;
});

it("keeps the customer walkthrough available before the settings migration", async () => {
  state.client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: null,
            error: { code: "PGRST205" },
          }),
        }),
      }),
    }),
  };
  expect(await loadJourneyVideo()).toEqual({
    url: "https://youtu.be/4TYv2PhG89A",
    available: false,
  });
});

it("uses the saved URL and refuses to save without persistence", async () => {
  state.client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { url: "https://youtu.be/abcdefghijk" },
            error: null,
          }),
        }),
      }),
    }),
  };
  expect(await loadJourneyVideo()).toEqual({
    url: "https://www.youtube.com/watch?v=abcdefghijk",
    available: true,
  });
  state.client = null;
  expect(await saveJourneyVideo("https://youtu.be/4TYv2PhG89A", "admin")).toBe(
    false,
  );
});

it("does not advertise success when the database rejects an update", async () => {
  state.client = {
    from: () => ({ upsert: async () => ({ error: { message: "offline" } }) }),
  };
  expect(await saveJourneyVideo("https://youtu.be/4TYv2PhG89A", "admin")).toBe(
    false,
  );
});
