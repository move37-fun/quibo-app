/**
 * Customer security settings — the MFA enrolment surface.
 *
 * Gated by CUSTOMER_MFA_ENABLED on top of CUSTOMER_DASHBOARD_ENABLED, so the
 * whole feature can ship dark and be lit per environment.
 *
 * NOTE WHAT IT DELIBERATELY DOES *NOT* REDIRECT ON. A `challenge` decision goes
 * to /login/verify like everywhere else, but an `enrol` decision must be SERVED
 * here: this is the page that resolves it, so redirecting on it would loop.
 *
 * That pairs with the flag derivation in config/mfa.ts to give the invariant
 * which makes the two flags safe together: `enrol` is only reachable when
 * CUSTOMER_MFA_REQUIRED is true, that requires CUSTOMER_MFA_ENABLED, and
 * CUSTOMER_MFA_ENABLED is what renders this page — so the gate can never send a
 * customer to a 404.
 *
 * Unenrolment needs no extra guard: anyone who reaches this page while enrolled
 * is already at aal2 by construction of that same gate.
 */

import { notFound, redirect } from "next/navigation";
import { MfaEnrolment } from "@/components/dashboard/MfaEnrolment";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { CUSTOMER_MFA_ENABLED } from "@/config/mfa";
import { readCustomerGate } from "@/lib/auth/customer-session";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";

// Auth state is per-request; never cache this page.
export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  if (!CUSTOMER_DASHBOARD_ENABLED) notFound();
  if (!CUSTOMER_MFA_ENABLED) notFound();

  const gate = await readCustomerGate();
  if (!gate.signedIn) redirect("/login");
  if (gate.decision === "challenge") redirect("/login/verify");

  const cfg = getSupabaseAnonConfig();

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col p-6 sm:p-10">
      {cfg ? (
        <MfaEnrolment url={cfg.url} anonKey={cfg.anonKey} />
      ) : (
        <p className="text-sm text-destructive">
          Two-step sign-in is not configured in this environment.
        </p>
      )}
    </main>
  );
}
