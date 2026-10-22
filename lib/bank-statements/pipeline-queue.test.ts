import { expect, it, vi } from "vitest";

const from = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ from }),
}));

import { preparePipelineDispatch } from "./pipeline-queue";

it("clears a capacity wait reason when a paused batch is requeued", async () => {
  const batchId = "11111111-1111-4111-8111-111111111111";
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
                data: [{ batch_id: batchId }],
                error: null,
              }),
            }),
          }),
        }),
      };
    },
  });

  await expect(preparePipelineDispatch(batchId)).resolves.toEqual({
    kind: "ready",
  });
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ state: "pending", reason: null }),
  );
});
