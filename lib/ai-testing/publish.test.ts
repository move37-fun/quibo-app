import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ compare: vi.fn() }));
vi.mock("./compare", () => ({ compareRuns: mocks.compare }));

import {
  acknowledgeComparison,
  openComparison,
  publishPrompt,
} from "./publish";

const input = {
  draftId: "dddddddd-0000-4000-8000-000000000005",
  draftRunId: "eeeeeeee-0000-4000-8000-000000000002",
  baselineRunId: "eeeeeeee-0000-4000-8000-000000000001",
  actor: {
    id: "ffffffff-0000-4000-8000-000000000001",
    email: "admin@example.invalid",
    role: "admin",
    display_name: null,
    avatar_url: null,
  },
} as const;

function client(error: { code: string } | null = null) {
  return {
    rpc: vi
      .fn()
      .mockResolvedValue({ data: error ? null : { action: "view" }, error }),
  } as unknown as SupabaseClient & { rpc: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.compare.mockResolvedValue({ summary: { comparedFiles: 1 } });
});

it("records a view only after loading the actual saved comparison", async () => {
  const db = client();
  const result = await openComparison(db, input);
  expect(result.comparison.summary.comparedFiles).toBe(1);
  expect(mocks.compare).toHaveBeenCalledWith(
    db,
    input.baselineRunId,
    input.draftRunId,
    input.actor,
  );
  expect(db.rpc).toHaveBeenCalledWith(
    "record_ai_prompt_comparison",
    expect.objectContaining({ p_action: "view", p_draft_id: input.draftId }),
  );
  mocks.compare.mockRejectedValueOnce(new Error("read failed"));
  await expect(openComparison(db, input)).rejects.toThrow("read failed");
  expect(db.rpc).toHaveBeenCalledTimes(1);
});

it("does not acknowledge or publish on a different actor, invalid ID or failed SQL gate", async () => {
  const db = client({ code: "23514" });
  await expect(acknowledgeComparison(db, input)).rejects.toMatchObject({
    code: "conflict",
  });
  await expect(publishPrompt(db, input)).rejects.toMatchObject({
    code: "conflict",
  });
  await expect(
    publishPrompt(db, {
      ...input,
      actor: { ...input.actor, role: "user" } as never,
    }),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    publishPrompt(db, { ...input, draftId: "bogus" }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(db.rpc).toHaveBeenCalledTimes(2);
});

it("sends actor attribution to the single transactional publish RPC", async () => {
  const db = client();
  await publishPrompt(db, input);
  expect(db.rpc).toHaveBeenCalledWith("publish_ai_prompt_version", {
    p_draft_id: input.draftId,
    p_draft_run_id: input.draftRunId,
    p_baseline_run_id: input.baselineRunId,
    p_actor_id: input.actor.id,
    p_actor_email: input.actor.email,
  });
});
