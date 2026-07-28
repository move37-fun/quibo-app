/**
 * Admin-only: change another profile's role — promote to admin, or revoke admin
 * access back to `user`.
 *
 * Gated identically to its siblings (/api/admin/invite, /api/admin/file-url): the
 * dashboard flag 404s the route, then the acting user's role is read server-side via
 * getCurrentProfile(). The acting admin's id comes from that SESSION, never from the
 * request body — that is what makes the self-demotion guard meaningful.
 *
 * The two lockout guards (no self-demotion, no demoting the last admin) are enforced
 * in setProfileRole, so they cannot be bypassed by calling this endpoint directly.
 */

import { type NextRequest, NextResponse } from "next/server";
import { ADMIN_ROLE, type AppRole } from "@/config/admin";
import { setProfileRole } from "@/lib/admin/admins";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";

// Mutates — never prerender or cache.
export const dynamic = "force-dynamic";

const ROLES: AppRole[] = [ADMIN_ROLE, "user"];

function isAppRole(value: unknown): value is AppRole {
  return typeof value === "string" && ROLES.includes(value as AppRole);
}

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    id?: unknown;
    role?: unknown;
  } | null;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!id || !isAppRole(body?.role)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const result = await setProfileRole(id, body.role, profile.id);
  if (!result.ok) {
    // A refused role change is the most audit-worthy event on this route — "someone
    // tried to demote the last admin" is exactly what a trail is for. Only log the
    // lockout guards (which carry a `reason`), not a plain bad target id.
    if (result.reason) {
      await logAdminAction({
        action: "admin_role_changed",
        actor: profile,
        subjectType: "profile",
        subjectId: id,
        outcome: "denied",
        metadata: { attemptedRole: body.role, reason: result.reason },
      });
    }
    // 409: the request was well-formed but would lock someone out.
    const status = result.reason ? 409 : 400;
    return NextResponse.json(
      { error: result.error, reason: result.reason },
      { status },
    );
  }

  await logAdminAction({
    action: "admin_role_changed",
    actor: profile,
    subjectType: "profile",
    subjectId: id,
    metadata: { from: result.previousRole, to: result.role },
  });

  return NextResponse.json({ ok: true, role: result.role });
}
