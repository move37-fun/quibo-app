import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { listPromptVersions, savePromptDraft } from "@/lib/ai-testing/drafts";
import { TestRunError } from "@/lib/ai-testing/runs";
import type { PromptKind } from "@/lib/ai-testing/types";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function failure(error: unknown) {
  const code = error instanceof TestRunError ? error.code : "unavailable";
  const status =
    code === "invalid"
      ? 400
      : code === "not_found"
        ? 404
        : code === "conflict"
          ? 409
          : code === "forbidden"
            ? 403
            : 503;
  return NextResponse.json({ error: code }, { status });
}

export async function GET() {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client) return failure(new TestRunError("unavailable"));
  try {
    return NextResponse.json(
      await listPromptVersions(client, gate.session.profile),
    );
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client) return failure(new TestRunError("unavailable"));
  const body = await request.json().catch(() => null);
  if (
    !body ||
    typeof body.kind !== "string" ||
    typeof body.template !== "string" ||
    typeof body.changeNote !== "string"
  )
    return failure(new TestRunError("invalid"));
  try {
    const draft = await savePromptDraft(client, {
      kind: body.kind as PromptKind,
      template: body.template,
      changeNote: body.changeNote,
      actor: gate.session.profile,
    });
    const audited = await logAdminAction({
      action: "ai_prompt_draft_saved",
      actor: gate.session.profile,
      subjectType: "table",
      subjectId: "ai_prompt_versions",
      metadata: {
        kind: draft.kind,
        version: draft.version,
        draftId: draft.id,
        contentSha256: draft.content_sha256,
      },
    });
    if (!audited)
      return NextResponse.json(
        { error: "audit_unavailable", draftId: draft.id },
        { status: 503 },
      );
    return NextResponse.json(draft, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}
