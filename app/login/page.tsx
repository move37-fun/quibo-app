/**
 * Shared login page. Dark unless the dashboard is enabled. If already signed in,
 * bounces to the role's home. Otherwise renders the magic-link form, handing the
 * runtime-resolved Supabase url + anon key down to the client component (no
 * NEXT_PUBLIC_ build-time vars — see lib/env.ts).
 *
 * Layout: a two-column split — a branded amber-gradient panel (design cue taken
 * from Shadcn Studio's two-column login, adapted by hand to our single-hue brand
 * and magic-link-only auth) and the sign-in form. The panel collapses on mobile,
 * where a compact brandmark stands in.
 */

import { notFound, redirect } from "next/navigation";
import { LoginForm } from "@/components/admin/LoginForm";
import { ADMIN_DASHBOARD_ENABLED, roleHomePath } from "@/config/admin";
import { getCurrentProfile } from "@/lib/admin/session";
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
  if (!ADMIN_DASHBOARD_ENABLED) notFound();

  const profile = await getCurrentProfile();
  if (profile) redirect(roleHomePath(profile.role));

  const cfg = getSupabaseAnonConfig();

  return (
    <main className="grid min-h-svh lg:grid-cols-2">
      {/* Branded panel — warm sidebar surface with the amber→pink logo glow. */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div aria-hidden className="tb-glow absolute inset-0" />
        <Brandmark className="relative z-10 flex items-center gap-2" />
        <div className="relative z-10 max-w-md space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight">
            The Quibo control room.
          </h1>
          <p className="text-muted-foreground">
            Leads, documents, payments and conversations — every
            subcontractor&apos;s journey, in one place.
          </p>
        </div>
        <p className="relative z-10 text-xs text-muted-foreground">
          Internal tool · staff access only
        </p>
      </div>

      {/* Sign-in form. */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm space-y-8">
          <Brandmark className="flex items-center gap-2 lg:hidden" />
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight">Sign in</h2>
            <p className="text-sm text-muted-foreground">
              Internal tool. Sign in with your work email — we&apos;ll send a
              one-time link.
            </p>
          </div>
          {cfg ? (
            <LoginForm url={cfg.url} anonKey={cfg.anonKey} />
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
