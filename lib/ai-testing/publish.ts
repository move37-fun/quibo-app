import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "@/lib/admin/session";
import { compareRuns } from "./compare";
import { requireAdminActor, TestRunError } from "./runs";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface PublicationInput {
  draftId: string;
  draftRunId: string;
  baselineRunId: string;
  actor: Profile;
}

function validate(input: PublicationInput): void {
  requireAdminActor(input.actor);
  if (
    !UUID.test(input.draftId) ||
    !UUID.test(input.draftRunId) ||
    !UUID.test(input.baselineRunId) ||
    input.draftRunId === input.baselineRunId
  )
    throw new TestRunError("invalid");
}

function rpcError(error: { code?: string } | null): never {
  if (error?.code === "22023") throw new TestRunError("invalid");
  if (error?.code === "23514" || error?.code === "23505")
    throw new TestRunError("conflict");
  throw new TestRunError("unavailable");
}

/** Viewing a saved diff creates the receipt needed for acknowledgment. */
export async function openComparison(
  client: SupabaseClient,
  input: PublicationInput,
) {
  validate(input);
  const comparison = await compareRuns(
    client,
    input.baselineRunId,
    input.draftRunId,
    input.actor,
  );
  const { data, error } = await client.rpc("record_ai_prompt_comparison", {
    p_draft_id: input.draftId,
    p_draft_run_id: input.draftRunId,
    p_baseline_run_id: input.baselineRunId,
    p_actor_id: input.actor.id,
    p_action: "view",
  });
  if (error || !data) rpcError(error);
  return { comparison, receipt: data };
}

/** The database rejects an acknowledgment without this actor's view receipt. */
export async function acknowledgeComparison(
  client: SupabaseClient,
  input: PublicationInput,
) {
  validate(input);
  const { data, error } = await client.rpc("record_ai_prompt_comparison", {
    p_draft_id: input.draftId,
    p_draft_run_id: input.draftRunId,
    p_baseline_run_id: input.baselineRunId,
    p_actor_id: input.actor.id,
    p_action: "acknowledge",
  });
  if (error || !data) rpcError(error);
  return data;
}

/** Active pointer, stale-baseline validation, and audit are one SQL transaction. */
export async function publishPrompt(
  client: SupabaseClient,
  input: PublicationInput,
) {
  validate(input);
  const { data, error } = await client.rpc("publish_ai_prompt_version", {
    p_draft_id: input.draftId,
    p_draft_run_id: input.draftRunId,
    p_baseline_run_id: input.baselineRunId,
    p_actor_id: input.actor.id,
    p_actor_email: input.actor.email,
  });
  if (error || !data) rpcError(error);
  return data;
}
