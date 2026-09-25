import { NextResponse } from "next/server";
import { ADMIN_ROLE } from "@/config/admin";
import { waitlistOnlyMode } from "@/config/waitlist";
import { readEnv } from "@/lib/env";
import { escapeForIlike } from "@/lib/live-questions/adopt";
import { createAuthServerClient } from "@/lib/supabase/auth-server";
import { getServiceSupabase } from "@/lib/supabase/server";

/** During the production waitlist, only staff may request a sign-in email. */
export async function POST(request: Request) {
  if (!waitlistOnlyMode())
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
  } | null;
  const email =
    typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@*]+@[^\s@*]+\.[^\s@*]+$/.test(email)) {
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  }
  const svc = getServiceSupabase();
  const base = readEnv("BASE_URL");
  if (!svc || !base || !/^https:\/\/[^/]+\/?$/.test(base))
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const { data: profile, error } = await svc
    .from("profiles")
    .select("id,role")
    .ilike("email", escapeForIlike(email))
    .maybeSingle();
  if (error)
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  // Same acknowledgement for a missing profile and a customer profile: the
  // public endpoint must not disclose which email belongs to staff.
  if (profile?.role !== ADMIN_ROLE) return NextResponse.json({ ok: true });
  // The cookie-bound auth client stores the PKCE verifier in this browser's
  // response cookies. A service-role client has no browser cookie and its
  // email link cannot be redeemed by /auth/callback's code exchange.
  const auth = await createAuthServerClient();
  if (!auth)
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const { error: sendError } = await auth.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: `${base.replace(/\/$/, "")}/auth/callback`,
      shouldCreateUser: false,
    },
  });
  if (sendError)
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  return NextResponse.json({ ok: true });
}
