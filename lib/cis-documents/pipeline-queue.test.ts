import { expect, it, vi } from "vitest";

const from = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ from }),
}));

import { prepareCisPipelineDispatch } from "./pipeline-queue";

it("requeues a due CIS capacity wait and clears its stale staff reason", async () => {
  const uploadLinkId = "11111111-1111-4111-8111-111111111111";
  const update = vi.fn();
  const oldDue = new Date(Date.now() - 60_000).toISOString();
  from.mockReturnValue({
    upsert: async () => ({ error: null }),
    select: () => ({
      eq: () => ({
        single: async () => ({
          data: {
            state: "paused",
            reason: "waiting_capacity",
            hop: 3,
            next_attempt_at: oldDue,
            give_up_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          },
          error: null,
        }),
      }),
    }),
    update: (patch: unknown) => {
      update(patch);
      return {
        eq: () => ({
          eq: () => ({
            eq: () => ({
              select: async () => ({
                data: [{ upload_link_id: uploadLinkId }],
                error: null,
              }),
            }),
          }),
        }),
      };
    },
  });
  await expect(prepareCisPipelineDispatch(uploadLinkId, 0)).resolves.toEqual({
    kind: "ready",
    hop: 3,
  });
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ state: "pending", reason: null }),
  );
});

it("retires a pending dispatch that exhausted its recovery window", async () => {
  const update = vi.fn();
  from.mockReturnValue({
    upsert: async () => ({ error: null }),
    select: () => ({
      eq: () => ({
        single: async () => ({
          data: {
            state: "pending",
            hop: 2,
            next_attempt_at: new Date(Date.now() - 90_000).toISOString(),
            give_up_at: new Date(Date.now() - 60_000).toISOString(),
          },
          error: null,
        }),
      }),
    }),
    update: (patch: unknown) => {
      update(patch);
      return {
        eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      };
    },
  });
  await expect(prepareCisPipelineDispatch("synthetic-id", 0)).resolves.toEqual({
    kind: "blocked",
  });
  expect(update).toHaveBeenCalledWith({
    state: "blocked",
    reason: "dispatch_expired",
  });
});
