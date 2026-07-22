/**
 * Admin-only: invite (or promote) another admin by email. Gated by the admin
 * role; the acting admin's id is recorded as invited_by. Thin wrapper over
 * inviteAdminByEmail so the client form gets a JSON result.
 */

import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_DASHBOARD_ENABLED, ADMIN_ROLE } from "@/config/admin";
import { getCurrentProfile } from "@/lib/admin/session";
import { inviteAdminByEmail } from "@/lib/admin/admins";

export async function POST(request: NextRequest) {
  if (!ADMIN_DASHBOARD_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  const profile = await getCurrentProfile();
  if (!profile || profile.role !== ADMIN_ROLE) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  // Minimal shape check — Supabase does the authoritative validation.
  if (!email || !email.includes("@")) {
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  }

  const result = await inviteAdminByEmail(email, profile.id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, status: result.status });
}
