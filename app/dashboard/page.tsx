/**
 * User dashboard — placeholder. This is where non-admin users land after sign-in.
 * The real user-facing dashboard is the NEXT feature; the routing + auth split
 * exists now so it drops in without touching auth. Requires a signed-in user.
 */

import { notFound, redirect } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ADMIN_DASHBOARD_ENABLED } from "@/config/admin";
import { displayNameFor } from "@/lib/admin/display-name";
import { getCurrentProfile } from "@/lib/admin/session";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  if (!ADMIN_DASHBOARD_ENABLED) notFound();
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  return (
    <main className="mx-auto flex min-h-svh max-w-lg flex-col justify-center p-6">
      <Card>
        <CardHeader>
          <CardTitle>You&apos;re signed in</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            Signed in as{" "}
            <span className="font-medium text-foreground">
              {displayNameFor(profile)}
            </span>
            .
          </p>
          <p>Your dashboard is coming soon.</p>
        </CardContent>
      </Card>
    </main>
  );
}
