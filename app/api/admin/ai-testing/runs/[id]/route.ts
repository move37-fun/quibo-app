import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { loadRunResults, updateRunNote } from "@/lib/ai-testing/results";
import { TestRunError } from "@/lib/ai-testing/runs";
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

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client) return failure(new TestRunError("unavailable"));
  try {
    const { id } = await context.params;
    return NextResponse.json(
      await loadRunResults(client, id, gate.session.profile),
    );
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client) return failure(new TestRunError("unavailable"));
  const body = await request.json().catch(() => null);
  if (!body || typeof body.note !== "string")
    return failure(new TestRunError("invalid"));
  try {
    const { id } = await context.params;
    await updateRunNote(client, id, body.note, gate.session.profile);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
