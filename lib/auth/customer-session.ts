/**
 * The customer surface's access gate — identity AND assurance level.
 *
 * WHY THIS IS NOT getCurrentProfile(). That function is shared with /admin, and
 * teaching it about MFA would change staff behaviour as a side effect of a
 * customer feature. This composes it instead: one getUser() for identity and
 * `factors`, one getClaims() for a VERIFIED aal, then the pure decision in
 * lib/auth/mfa-gate.ts.
 *
 * WHY getClaims() RATHER THAN mfa.getAuthenticatorAssuranceLevel(). The latter
 * avoids a call by decoding the local session, and would very probably be safe
 * here because getUser() has already validated that same token. getClaims()
 * verifies the JWT itself (locally via WebCrypto where the project uses
 * asymmetric signing keys), and an auth gate should read a verified claim
 * rather than depend on a chain of reasoning about why an unverified decode
 * happens to be sound.
 *
 * TWO WRAPPERS, because pages and routes must fail differently: a Server
 * Component redirects, a Route Handler returns a status. A route that
 * redirected would hand an XHR caller HTML where it expected JSON.
 *
 * ENFORCEMENT LIVES ONLY HERE. app/auth/callback/route.ts deliberately still
 * redirects to signedInHomePath() and lets the destination's gate bounce an
 * enrolled customer to the challenge — one extra hop for a single enforcement
 * point, the same reasoning that route already records for writing `signed_in`
 * in exactly one place, "or the two copies drift".
 */

import "server-only";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { CUSTOMER_MFA_REQUIRED } from "@/config/mfa";
import { type Profile, profileForUserId } from "@/lib/admin/session";
import {
  assuranceLevelFrom,
  customerGateDecision,
  type GateDecision,
  hasVerifiedFactor,
} from "@/lib/auth/mfa-gate";
import { createAuthServerClient } from "@/lib/supabase/auth-server";

export type CustomerGate =
  | { signedIn: false }
  | { signedIn: true; profile: Profile; decision: GateDecision };

/**
 * Resolve who this is and what they still owe.
 *
 * A discriminated union rather than a nullable profile beside a decision, so no
 * caller can read a decision that was never about anybody.
 */
export async function readCustomerGate(): Promise<CustomerGate> {
  const auth = await createAuthServerClient();
  if (!auth) return { signedIn: false };

  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) return { signedIn: false };

  const profile = await profileForUserId(user);
  // Unconfigured service role. Signed-out is the safe reading: it sends the
  // visitor to /login rather than serving a page whose role we cannot resolve.
  if (!profile) return { signedIn: false };

  const { data: claimsData } = await auth.auth.getClaims();
  const level = assuranceLevelFrom(
    (claimsData?.claims as { aal?: unknown } | undefined)?.aal,
  );

  return {
    signedIn: true,
    profile,
    decision: customerGateDecision({
      enrolled: hasVerifiedFactor(user.factors),
      level,
      required: CUSTOMER_MFA_REQUIRED,
    }),
  };
}

/**
 * Gate a customer Server Component. Redirects on anything but `allow`, and
 * returns the profile when access is granted.
 *
 * Call it AFTER the page's own flag checks, so a dark environment 404s rather
 * than redirecting to a sign-in surface it does not have.
 */
export async function requireCustomerSession(): Promise<Profile> {
  const gate = await readCustomerGate();
  if (!gate.signedIn) redirect("/login");
  if (gate.decision === "challenge") redirect("/login/verify");
  if (gate.decision === "enrol") redirect("/dashboard/security");
  return gate.profile;
}

export type CustomerApiGate =
  | { ok: true; profile: Profile }
  | { ok: false; response: NextResponse };

/**
 * Gate a customer Route Handler. Mirrors requireAdminApi's shape so call sites
 * read the same way: `if (!gate.ok) return gate.response;`.
 */
export async function requireCustomerApiSession(): Promise<CustomerApiGate> {
  const gate = await readCustomerGate();
  if (!gate.signedIn) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "unauthenticated" },
        { status: 401 },
      ),
    };
  }
  if (gate.decision !== "allow") {
    // 403, not 401: they ARE authenticated, they simply have not presented the
    // factor. A 401 would invite the client to re-run sign-in, which would land
    // them back here at aal1 — a loop rather than a fix.
    return {
      ok: false,
      response: NextResponse.json({ error: "mfa_required" }, { status: 403 }),
    };
  }
  return { ok: true, profile: gate.profile };
}
