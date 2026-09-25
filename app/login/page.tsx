/**
 * Shared login page — the ONE door into a session for staff and customers alike.
 * Dark only when BOTH dashboards are (AUTH_SURFACE_ENABLED, config/auth-surface.ts);
 * gating it on the admin flag alone used to 404 the only route into the customer
 * dashboard. If already signed in, bounces to the role's home — degraded to a lit
 * one, since either dashboard can be dark here. Otherwise renders the magic-link
 * form, handing the runtime-resolved Supabase url + anon key down to the client
 * component (no NEXT_PUBLIC_ build-time vars — see lib/env.ts).
 *
 * COPY IS AUDIENCE-NEUTRAL ON PURPOSE. It read as staff-only ("The Quibo control
 * room", "Internal tool · staff access only", "Work email") back when only staff
 * could reach it. A customer signing in must not be told they are somewhere they
 * shouldn't be, and branching the copy on which flag is lit would leak the
 * environment's configuration to anyone who loads the page. One page, one voice.
 *
 * Layout: a two-column split — a branded amber-gradient panel (design cue taken
 * from Shadcn Studio's two-column login, adapted by hand to our single-hue brand
 * and magic-link-only auth) and the sign-in form. The panel collapses on mobile,
 * where a compact brandmark stands in.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LoginForm } from "@/components/admin/LoginForm";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { AUTH_SURFACE_ENABLED } from "@/config/auth-surface";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { GOOGLE_AUTH_ENABLED } from "@/config/google-auth";
import { waitlistOnlyMode } from "@/config/waitlist";
import { getCurrentProfile } from "@/lib/admin/session";
import { signedInHomePath } from "@/lib/auth/home-path";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";

// Auth state is per-request; never cache this page.
export const dynamic = "force-dynamic";

function Brandmark({ className }: { className?: string }) {
  return (
    <span className={className}>
      {/* Bare brandmark (matches the marketing site's Navbar/Footer) — the SVG
          already carries the amber→pink glyph, so no gradient chip behind it. */}
      {/* biome-ignore lint/performance/noImgElement: static local brand SVG; next/image adds no value for a tiny inline mark */}
      <img src="/brandmark.svg" alt="" className="h-8 w-8" />
      <span className="text-lg font-bold tracking-tight">Quibo</span>
    </span>
  );
}

export default async function LoginPage() {
  if (!AUTH_SURFACE_ENABLED) notFound();

  const profile = await getCurrentProfile();
  if (profile) redirect(signedInHomePath(profile.role));

  const cfg = getSupabaseAnonConfig();
  const staffOnly = waitlistOnlyMode();

  return (
    <main className="grid min-h-svh lg:grid-cols-2">
      {/* Branded panel — warm sidebar surface with the amber→pink logo glow. */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div aria-hidden className="tb-glow absolute inset-0" />
        <Brandmark className="relative z-10 flex items-center gap-2" />
        <div className="relative z-10 max-w-md space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight">
            Your tax refund, tracked.
          </h1>
          <p className="text-muted-foreground">
            Documents, questions and progress: the whole claim in one place.
          </p>
        </div>
        {/* The "Internal tool · staff access only" footer line was removed with
            the flag decoupling — customers sign in here too now. That leaves the
            justify-between panel with two slots rather than three, so the
            headline sits at the foot under the brandmark, which is intended. */}
      </div>

      {/* Sign-in form. */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm space-y-8">
          <Brandmark className="flex items-center gap-2 lg:hidden" />
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight">Sign in</h2>
            <p className="text-sm text-muted-foreground">
              {staffOnly
                ? "Staff access. Enter your work email for a one-time sign-in link."
                : "Enter your email. We'll send you a one-time sign-in link."}
            </p>
          </div>
          {cfg ? (
            <div className="space-y-6">
              {/* accountsEnabled gates only the wording an unknown address
                  gets: the same flag that decides whether the sign-up link
                  below renders, so the error copy can never point at a /signup
                  that 404s in an admin-only environment. */}
              <LoginForm
                url={cfg.url}
                anonKey={cfg.anonKey}
                accountsEnabled={CUSTOMER_DASHBOARD_ENABLED && !staffOnly}
                staffOnly={staffOnly}
              />

              {GOOGLE_AUTH_ENABLED && !staffOnly ? (
                <>
                  <div className="flex items-center gap-3">
                    <span className="h-px flex-1 bg-border" />
                    <span className="text-xs text-muted-foreground">or</span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                  <GoogleButton url={cfg.url} anonKey={cfg.anonKey} />
                </>
              ) : null}

              {/* The sign-up link is shown only where signing up is possible.
                  In an admin-only environment /signup 404s, so offering it here
                  would send a staff member to a dead route — and it would also
                  leak which flags are lit, which is the same reason the rest of
                  this page's copy is audience-neutral. */}
              {CUSTOMER_DASHBOARD_ENABLED && !staffOnly ? (
                <p className="text-sm text-muted-foreground">
                  New here?{" "}
                  <Link href="/signup" className="underline underline-offset-4">
                    Create an account
                  </Link>
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-destructive">
              Sign-in is not configured in this environment.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
