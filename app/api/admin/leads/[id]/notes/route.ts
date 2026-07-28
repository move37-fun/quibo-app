/**
 * Admin-only: append a note to a lead's timeline. Same gate as the sibling PATCH
 * route (flag → 404, non-admin → 403), via requireAdminApi.
 *
 * The author is always the acting admin's profile id from the session — never a
 * value from the request body. Notes are append-only: there is no edit or delete
 * endpoint by design, so the timeline can't be quietly rewritten.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { fetchById } from "@/lib/admin/data";
import { addLeadNote, MAX_NOTE_LENGTH } from "@/lib/admin/lead-workflow";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    body?: unknown;
  } | null;
  const text = typeof body?.body === "string" ? body.body.trim() : "";

  if (!text) {
    return NextResponse.json({ error: "empty_body" }, { status: 400 });
  }
  if (text.length > MAX_NOTE_LENGTH) {
    return NextResponse.json({ error: "body_too_long" }, { status: 400 });
  }

  // Check the lead exists first: the FK would reject an orphan anyway, but a 404
  // is a clearer answer than a 500 from a constraint violation.
  const lead = await fetchById("leads", id, "id");
  if (!lead) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const result = await addLeadNote(id, profile.id, text);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }

  // Best-effort: the note is already saved and attributed on the timeline, so a failed
  // audit write must not fail the request. Length only — the text stays in lead_notes
  // rather than being copied into a second table (see the PII rule in lib/admin/audit.ts).
  await logAdminAction({
    action: "lead_note_added",
    actor: profile,
    subjectType: "lead",
    subjectId: id,
    leadId: id,
    metadata: { length: text.length },
  });

  return NextResponse.json({ ok: true });
}
