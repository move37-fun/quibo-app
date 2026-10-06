/**
 * Sign-in completion. The single place a session is established, whichever way the
 * credential reached the browser: we redeem it (cookies written on this route response),
 * resolve the role, and bounce to the role's home. Any failure routes back to /login with
 * a coarse error tag (no detail leaked to the URL).
 *
 * Two redemption mechanisms, because there are two ways in:
 *
 *   ?code=…               the ssr client's PKCE flow (flowType: "pkce"), used by the login
 *                         form. exchangeCodeForSession needs the code_verifier cookie, so
 *                         it only works in the browser that asked for the link.
 *   ?token_hash=…&type=…  a link an admin minted for someone else (createLoginLink in
 *                         lib/admin/admins.ts). verifyOtp needs no verifier, which is the
 *                         entire point — the person redeeming it is not the person who
 *                         generated it, and is on a different machine, so PKCE could not
 *                         carry this case at all.
 *
 * Both branches share the tail, which is why this stayed one route rather than gaining a
 * sibling /auth/confirm: `signed_in` should be written in exactly one place, or the two
 * copies drift.
 *
 * Note /auth/* is deliberately absent from the middleware matcher — this route writes its
 * own session cookies onto its own response.
 */

import { type NextRequest, NextResponse } from "next/server";
import { AUTH_SURFACE_ENABLED } from "@/config/auth-surface";
import { logAdminAction } from "@/lib/admin/audit";
import { getCurrentProfile } from "@/lib/admin/session";
import { signedInHomePath } from "@/lib/auth/home-path";
import { createAuthServerClient } from "@/lib/supabase/auth-server";

/**
 * Email-link types this route will redeem. Narrow on purpose: verifyOtp's EmailOtpType is
 * `… | (string & {})`, i.e. structurally just `string`, so an un-narrowed param would let a
 * caller drive any GoTrue verification type — recovery, email_change, signup — down a path
 * built for one. We only ever mint "magiclink", so that is all we accept.
 */
const REDEEMABLE_TYPES = ["magiclink"] as const;
type RedeemableType = (typeof REDEEMABLE_TYPES)[number];

function isRedeemableType(value: string | null): value is RedeemableType {
  return (REDEEMABLE_TYPES as readonly string[]).includes(value ?? "");
}

/** Keep the browser's host: Next dev can expose localhost in request.url for 127.0.0.1. */
function redirectToPath(path: string): NextResponse {
  return new NextResponse(null, { status: 307, headers: { Location: path } });
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);

  // Either dashboard being lit keeps this door open — see config/auth-surface.ts.
  // Gating on ADMIN_DASHBOARD_ENABLED alone made a customer-only environment
  // unable to redeem a magic link at all, so /dashboard was reachable only by
  // someone already holding a session cookie.
  if (!AUTH_SURFACE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");

  // Tag kept as missing_code for continuity — it means "no credential at all", and
  // nothing reads the value.
  if (!code && !tokenHash) {
    return redirectToPath("/login?error=missing_code");
  }

  const auth = await createAuthServerClient();
  if (!auth) {
    return redirectToPath("/login?error=unconfigured");
  }

  if (code) {
    const { error } = await auth.auth.exchangeCodeForSession(code);
    if (error) {
      return redirectToPath("/login?error=exchange_failed");
    }
  } else if (tokenHash) {
    const type = searchParams.get("type");
    // Checked before the call, not inside it: an unrecognised type means a malformed or
    // hand-crafted link, and the right answer is to not ask GoTrue at all.
    if (!isRedeemableType(type)) {
      return redirectToPath("/login?error=invalid_type");
    }
    const { error } = await auth.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    if (error) {
      // Expired, already-used and forged tokens all land here on the same coarse tag, so
      // the URL never tells someone which of the three they are holding.
      return redirectToPath("/login?error=exchange_failed");
    }
  }

  // Role-route: admins to /admin, everyone else to /dashboard — degraded to whichever
  // of the two is actually lit here (see lib/auth/home-path.ts).
  const profile = await getCurrentProfile();

  // Log every role, not just admins. LoginForm sets shouldCreateUser: false, so no account
  // is created by signing in: the accounts that exist are invited staff, people whose admin
  // access was revoked, and customers provisioned for /dashboard. A non-admin sign-in is
  // therefore an ordinary customer OR a revoked admin, and the audit trail can't tell them
  // apart from the role alone — which is exactly why it records every one.
  if (profile) {
    await logAdminAction({
      action: "signed_in",
      actor: profile,
      subjectType: "session",
      subjectId: profile.id,
      metadata: { role: profile.role },
    });
  }

  // signedInHomePath, not roleHomePath: the role's own home may be dark in this
  // environment, and a successful sign-in that lands on a 404 reads as a broken
  // link. The profileless fallback goes through it too, for the same reason.
  const dest = signedInHomePath(profile?.role ?? "user");
  return redirectToPath(dest);
}
