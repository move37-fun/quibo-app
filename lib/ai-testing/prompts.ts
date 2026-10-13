import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  renderPromptTemplate,
  validatePromptTemplate,
} from "./prompt-template";
import type { PromptKind, PromptStatus } from "./types";

export type PromptScope =
  | { kind: "live"; batchId: string }
  | { kind: "admin_test"; runId: string; draftId?: string };

export interface ResolvedPromptVersion {
  id: string;
  kind: PromptKind;
  version: number;
  status: PromptStatus;
  template: string;
  text: string;
  contentSha256: string;
}

async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** A live batch pins the active set atomically on first use; test runs use their saved set. */
export async function resolvePromptVersion(input: {
  client: SupabaseClient;
  kind: PromptKind;
  scope: PromptScope;
}): Promise<ResolvedPromptVersion> {
  let ids: Record<string, unknown> | null = null;
  if (input.scope.kind === "live") {
    const { data, error } = await input.client.rpc("pin_live_prompt_versions", {
      p_batch_id: input.scope.batchId,
    });
    if (error || !data || typeof data !== "object" || Array.isArray(data))
      throw new Error("Could not pin live AI prompts");
    ids = data as Record<string, unknown>;
  } else {
    const { data, error } = await input.client
      .from("ai_test_runs")
      .select("prompt_version_ids")
      .eq("id", input.scope.runId)
      .maybeSingle();
    if (
      error ||
      !data ||
      !data.prompt_version_ids ||
      typeof data.prompt_version_ids !== "object" ||
      Array.isArray(data.prompt_version_ids)
    )
      throw new Error("Could not read test run prompts");
    ids = data.prompt_version_ids as Record<string, unknown>;
  }
  const id = ids[input.kind];
  if (
    typeof id !== "string" ||
    !id ||
    (input.scope.kind === "admin_test" &&
      input.scope.draftId !== undefined &&
      input.scope.draftId !== id)
  )
    throw new Error("Prompt version missing from pinned set");

  const { data: row, error } = await input.client
    .from("ai_prompt_versions")
    .select("id,kind,version,status,prompt_text,content_sha256")
    .eq("id", id)
    .maybeSingle();
  if (
    error ||
    !row ||
    row.kind !== input.kind ||
    !["draft", "published"].includes(row.status) ||
    (input.scope.kind === "live" && row.status !== "published") ||
    typeof row.prompt_text !== "string" ||
    typeof row.content_sha256 !== "string" ||
    validatePromptTemplate(input.kind, row.prompt_text) ||
    (await sha256(row.prompt_text)) !== row.content_sha256
  )
    throw new Error("Pinned AI prompt is unavailable or invalid");

  return {
    id: row.id as string,
    kind: input.kind,
    version: row.version as number,
    status: row.status as PromptStatus,
    template: row.prompt_text,
    text: renderPromptTemplate(input.kind, row.prompt_text),
    contentSha256: row.content_sha256,
  };
}

/** Customer workers and admin fallbacks share the same fail-closed live resolver. */
export async function resolveLivePromptVersion(
  kind: PromptKind,
  batchId: string,
): Promise<ResolvedPromptVersion | null> {
  const client = getServiceSupabase();
  if (!client || !batchId) return null;
  try {
    return await resolvePromptVersion({
      client,
      kind,
      scope: { kind: "live", batchId },
    });
  } catch {
    return null;
  }
}

export async function resolveTestPromptVersion(
  kind: PromptKind,
  runId: string,
): Promise<ResolvedPromptVersion | null> {
  const client = getServiceSupabase();
  if (!client || !runId) return null;
  try {
    return await resolvePromptVersion({
      client,
      kind,
      scope: { kind: "admin_test", runId },
    });
  } catch {
    return null;
  }
}
