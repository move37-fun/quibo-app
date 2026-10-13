import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "@/lib/admin/session";
import {
  renderPromptTemplate,
  validatePromptTemplate,
} from "./prompt-template";
import { requireAdminActor, TestRunError } from "./runs";
import { PROMPT_KINDS, type PromptKind } from "./types";

export async function listPromptVersions(
  client: SupabaseClient,
  actor: Profile,
) {
  requireAdminActor(actor);
  const { data, error } = await client
    .from("ai_prompt_versions")
    .select(
      "id,kind,version,status,is_active,prompt_text,content_sha256,change_note,created_by,created_at,published_at,publication_evidence",
    )
    .order("kind", { ascending: true })
    .order("version", { ascending: false });
  if (error) throw new TestRunError("unavailable");
  return (data ?? []).map((row) => ({
    id: row.id as string,
    kind: row.kind as PromptKind,
    version: row.version as number,
    status: row.status as string,
    isActive: row.is_active as boolean,
    template: row.prompt_text as string,
    renderedText: renderPromptTemplate(row.kind as PromptKind, row.prompt_text),
    contentSha256: row.content_sha256 as string,
    changeNote: row.change_note as string | null,
    createdBy: row.created_by as string,
    createdAt: row.created_at as string,
    publishedAt: row.published_at as string | null,
    publicationEvidence: row.publication_evidence ?? [],
  }));
}

async function textSha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** A saved edit is a new immutable version, including when revising a draft. */
export async function savePromptDraft(
  client: SupabaseClient,
  input: {
    kind: PromptKind;
    template: string;
    changeNote: string;
    actor: Profile;
  },
) {
  requireAdminActor(input.actor);
  if (
    !PROMPT_KINDS.includes(input.kind) ||
    typeof input.template !== "string" ||
    validatePromptTemplate(input.kind, input.template) ||
    typeof input.changeNote !== "string" ||
    input.changeNote.trim().length < 5 ||
    input.changeNote.length > 1000
  )
    throw new TestRunError("invalid");
  const { data: latest, error: readError } = await client
    .from("ai_prompt_versions")
    .select("version")
    .eq("kind", input.kind)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (readError || !latest) throw new TestRunError("unavailable");
  const { data, error } = await client
    .from("ai_prompt_versions")
    .insert({
      kind: input.kind,
      version: latest.version + 1,
      status: "draft",
      is_active: false,
      prompt_text: input.template,
      content_sha256: await textSha256(input.template),
      change_note: input.changeNote.trim(),
      created_by: input.actor.id,
    })
    .select("id,kind,version,status,content_sha256")
    .single();
  if (error)
    throw new TestRunError(error.code === "23505" ? "conflict" : "unavailable");
  if (!data) throw new TestRunError("unavailable");
  return data;
}
