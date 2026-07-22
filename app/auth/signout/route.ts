/**
 * Sign out: clear the Supabase session (ssr client clears the auth cookies on this
 * route response) and redirect to /login. POST-only so it isn't triggered by
 * prefetch/navigation.
 */

import { NextResponse, type NextRequest } from "next/server";
import { createAuthServerClient } from "@/lib/supabase/auth-server";

export async function POST(request: NextRequest) {
  const auth = await createAuthServerClient();
  if (auth) await auth.auth.signOut();
  // 303 so the POST becomes a GET on /login.
  return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
}
