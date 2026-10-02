/**
 * Sign out: clear the Supabase session (ssr client clears the auth cookies on this
 * route response) and redirect to /login. POST-only so it isn't triggered by
 * prefetch/navigation.
 *
 * Note this route has no ADMIN_DASHBOARD_ENABLED check and serves non-admins too, which
 * is why logAdminAction tolerates an unconfigured environment rather than throwing.
 */

import { NextResponse } from "next/server";
import { logAdminAction } from "@/lib/admin/audit";
import { getCurrentProfile } from "@/lib/admin/session";
import { createAuthServerClient } from "@/lib/supabase/auth-server";

export async function POST() {
  const auth = await createAuthServerClient();

  // Resolve who is leaving BEFORE destroying the session — after signOut() there is no
  // identity left to attribute the event to. One extra profile read on a rare action.
  const profile = auth ? await getCurrentProfile() : null;

  if (auth) await auth.auth.signOut();

  if (profile) {
    await logAdminAction({
      action: "signed_out",
      actor: profile,
      subjectType: "session",
      subjectId: profile.id,
      metadata: { role: profile.role },
    });
  }

  // 303 turns the POST into a GET; a relative Location preserves the cookie host.
  return new NextResponse(null, {
    status: 303,
    headers: { Location: "/login" },
  });
}
