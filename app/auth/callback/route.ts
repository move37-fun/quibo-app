/**
 * Magic-link callback. Supabase redirects here with a PKCE `code` (the ssr client
 * uses flowType: "pkce"). We exchange it for a session (cookies written on this
 * route response), resolve the role, and bounce to the role's home. Any failure
 * routes back to /login with a coarse error tag (no detail leaked to the URL).
 */

import { type NextRequest, NextResponse } from "next/server";
import { ADMIN_DASHBOARD_ENABLED, roleHomePath } from "@/config/admin";
import { logAdminAction } from "@/lib/admin/audit";
import { getCurrentProfile } from "@/lib/admin/session";
import { createAuthServerClient } from "@/lib/supabase/auth-server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);

  if (!ADMIN_DASHBOARD_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  const code = searchParams.get("code");
  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const auth = await createAuthServerClient();
  if (!auth) {
    return NextResponse.redirect(`${origin}/login?error=unconfigured`);
  }

  const { error } = await auth.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(`${origin}/login?error=exchange_failed`);
  }

  // Role-route: admins to /admin, everyone else to /dashboard.
  const profile = await getCurrentProfile();

  // Log every role, not just admins. LoginForm sets shouldCreateUser: false, so the only
  // accounts that exist are invited staff and people whose admin access was revoked —
  // which makes a non-admin sign-in the more interesting of the two events, not the less.
  if (profile) {
    await logAdminAction({
      action: "signed_in",
      actor: profile,
      subjectType: "session",
      subjectId: profile.id,
      metadata: { role: profile.role },
    });
  }

  const dest = profile ? roleHomePath(profile.role) : "/dashboard";
  return NextResponse.redirect(`${origin}${dest}`);
}
