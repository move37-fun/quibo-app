/**
 * Admin-only: invite (or promote) another admin by email. Gated by the admin
 * role; the acting admin's id is recorded as invited_by. Thin wrapper over
 * inviteAdminByEmail so the client form gets a JSON result.
 */

import { type NextRequest, NextResponse } from "next/server";
import { inviteAdminByEmail } from "@/lib/admin/admins";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
  } | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  // Minimal shape check — Supabase does the authoritative validation.
  if (!email?.includes("@")) {
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  }

  const result = await inviteAdminByEmail(email, profile.id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  // The subject is the email, not a profile id: inviteAdminByEmail returns only
  // invited|promoted, and its promote branch updates by email without reading the id
  // back. The email identifies the person just as well and needs no extra query.
  await logAdminAction({
    action: "admin_invited",
    actor: profile,
    subjectType: "profile",
    subjectId: email,
    metadata: { status: result.status },
  });

  return NextResponse.json({ ok: true, status: result.status });
}
