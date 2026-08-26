/**
 * The second-factor challenge screen.
 *
 * It sits under /login rather than /dashboard because it is part of signing in:
 * the customer is authenticated but not yet assured, and /dashboard's own gate
 * is what sent them here. It reads AUTH_SURFACE_ENABLED for the same reason
 * /login and /auth/callback do — this is part of the shared sign-in surface,
 * and gating it on either dashboard's flag alone would dark it in an
 * environment where sign-in exists.
 *
 * IT REFUSES TO RENDER IN ANY OTHER STATE. Someone already at aal2 would be
 * staring at a form that cannot advance them, and an unenrolled visitor has no
 * code to type; both go to their home instead. That check is also what stops
 * this page becoming a second, weaker copy of the gate.
 */

import { notFound, redirect } from "next/navigation";
import { MfaChallengeForm } from "@/components/auth/MfaChallengeForm";
import { AUTH_SURFACE_ENABLED } from "@/config/auth-surface";
import { readCustomerGate } from "@/lib/auth/customer-session";
import { signedInHomePath } from "@/lib/auth/home-path";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";

// Auth state is per-request; never cache this page.
export const dynamic = "force-dynamic";

export default async function VerifyPage() {
  if (!AUTH_SURFACE_ENABLED) notFound();

  const gate = await readCustomerGate();
  if (!gate.signedIn) redirect("/login");
  // signedInHomePath, not roleHomePath: the role's own home may be dark here,
  // and bouncing a verified customer onto a 404 reads as a broken sign-in.
  if (gate.decision !== "challenge") {
    redirect(signedInHomePath(gate.profile.role));
  }

  const cfg = getSupabaseAnonConfig();

  return (
    <main className="flex min-h-svh items-center justify-center p-6 sm:p-10">
      <div className="w-full max-w-sm">
        {cfg ? (
          <MfaChallengeForm url={cfg.url} anonKey={cfg.anonKey} />
        ) : (
          <p className="text-sm text-destructive">
            Sign-in is not configured in this environment.
          </p>
        )}
      </div>
    </main>
  );
}
