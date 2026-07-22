/**
 * Shared login page. Dark unless the dashboard is enabled. If already signed in,
 * bounces to the role's home. Otherwise renders the magic-link form, handing the
 * runtime-resolved Supabase url + anon key down to the client component (no
 * NEXT_PUBLIC_ build-time vars — see lib/env.ts).
 */

import { notFound, redirect } from "next/navigation";
import { ADMIN_DASHBOARD_ENABLED, roleHomePath } from "@/config/admin";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";
import { getCurrentProfile } from "@/lib/admin/session";
import { LoginForm } from "@/components/admin/LoginForm";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

// Auth state is per-request; never cache this page.
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (!ADMIN_DASHBOARD_ENABLED) notFound();

  const profile = await getCurrentProfile();
  if (profile) redirect(roleHomePath(profile.role));

  const cfg = getSupabaseAnonConfig();

  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Quibo admin</CardTitle>
          <CardDescription>
            Internal tool. Sign in with your work email.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {cfg ? (
            <LoginForm url={cfg.url} anonKey={cfg.anonKey} />
          ) : (
            <p className="text-sm text-destructive">
              Sign-in is not configured in this environment.
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
