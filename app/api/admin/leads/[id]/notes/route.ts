/**
 * Admin-only: append a note to a lead's timeline. Same gate as the sibling PATCH
 * route (flag → 404, non-admin → 403).
 *
 * The author is always the acting admin's profile id from the session — never a
 * value from the request body. Notes are append-only: there is no edit or delete
 * endpoint by design, so the timeline can't be quietly rewritten.
 */

import { type NextRequest, NextResponse } from "next/server";
import { ADMIN_DASHBOARD_ENABLED, ADMIN_ROLE } from "@/config/admin";
import { fetchById } from "@/lib/admin/data";
import { addLeadNote, MAX_NOTE_LENGTH } from "@/lib/admin/lead-workflow";
import { getCurrentProfile } from "@/lib/admin/session";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!ADMIN_DASHBOARD_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }
  const profile = await getCurrentProfile();
  if (!profile || profile.role !== ADMIN_ROLE) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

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
  return NextResponse.json({ ok: true });
}
