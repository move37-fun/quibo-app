/**
 * Customer sign-up — the route by which a subbie gets an account without a staff
 * member provisioning them by hand.
 *
 * GATED ON CUSTOMER_DASHBOARD_ENABLED ALONE, not the derived AUTH_SURFACE_ENABLED
 * that /login uses. The distinction is deliberate: /login is a shared door and
 * must be lit whenever EITHER dashboard is, but there is nothing to sign up FOR
 * when the customer dashboard is dark — and lighting self-serve provisioning in
 * an admin-only environment would let anyone create accounts on an internal
 * deployment. So this page is strictly the narrower gate.
 *
 * Layout mirrors app/login/page.tsx (two-column split, amber-gradient panel,
 * compact brandmark on mobile) so the two doors read as one product. The panel
 * copy differs — this one speaks to someone who has just used the calculator.
 */

import { notFound, redirect } from "next/navigation";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { SignupForm } from "@/components/auth/SignupForm";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { GOOGLE_AUTH_ENABLED } from "@/config/google-auth";
import { getCurrentProfile } from "@/lib/admin/session";
import { signedInHomePath } from "@/lib/auth/home-path";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";

// Auth state is per-request; never cache this page.
export const dynamic = "force-dynamic";

function Brandmark({ className }: { className?: string }) {
  return (
    <span className={className}>
      {/* biome-ignore lint/performance/noImgElement: static local brand SVG; next/image adds no value for a tiny inline mark */}
      <img src="/brandmark.svg" alt="" className="h-8 w-8" />
      <span className="text-lg font-bold tracking-tight">Quibo</span>
    </span>
  );
}

export default async function SignupPage() {
  if (!CUSTOMER_DASHBOARD_ENABLED) notFound();

  // Already signed in — send them where they belong rather than offering to
  // create a second account. Via signedInHomePath, so an admin who lands here
  // in a customer-only environment is not redirected to a dark /admin.
  const profile = await getCurrentProfile();
  if (profile) redirect(signedInHomePath(profile.role));

  const cfg = getSupabaseAnonConfig();

  return (
    <main className="grid min-h-svh lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div aria-hidden className="tb-glow absolute inset-0" />
        <Brandmark className="relative z-10 flex items-center gap-2" />
        <div className="relative z-10 max-w-md space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight">
            Pick up where you left off.
          </h1>
          <p className="text-muted-foreground">
            Create an account to send us your statements, answer a few questions
            and see the figures we&apos;ll put on your return.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm space-y-8">
          <Brandmark className="flex items-center gap-2 lg:hidden" />
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight">
              Create your account
            </h2>
            <p className="text-sm text-muted-foreground">
              No password — we&apos;ll email you a one-time link.
            </p>
          </div>

          {cfg ? (
            <div className="space-y-6">
              <SignupForm url={cfg.url} anonKey={cfg.anonKey} />

              {GOOGLE_AUTH_ENABLED ? (
                <>
                  <div className="flex items-center gap-3">
                    <span className="h-px flex-1 bg-border" />
                    <span className="text-xs text-muted-foreground">or</span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                  <GoogleButton
                    url={cfg.url}
                    anonKey={cfg.anonKey}
                    label="Sign up with Google"
                  />
                </>
              ) : null}

              {/* A plain `<a>`, not `<Link>`: /login is consent-suppressed
                  (CONSENT.INTERNAL_ROUTE_PREFIXES), and a soft navigation would
                  carry a resident fbevents.js onto it — suppression stops our
                  PageView but cannot unload Meta's script. A document
                  navigation starts the next page with no pixel at all. See
                  .claude/rules/consent.md. */}
              <p className="text-sm text-muted-foreground">
                Already have an account?{" "}
                <a href="/login" className="underline underline-offset-4">
                  Sign in
                </a>
              </p>
            </div>
          ) : (
            <p className="text-sm text-destructive">
              Sign-up is not configured in this environment.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
