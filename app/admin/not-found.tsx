/**
 * Admin 404 — the fallback for `notFound()` thrown by any /admin page. Today that's
 * a missing or deleted lead in app/admin/leads/[id]/page.tsx; before this file, staff
 * were dropped onto Next's bare default 404, outside the admin shell entirely. Like
 * error.tsx, it renders as a child of layout.tsx so the sidebar and theme survive.
 *
 * Deliberately NOT used for the feature-gate 404: the `notFound()` at
 * app/admin/layout.tsx:28 (ADMIN_DASHBOARD_ENABLED off) is thrown *in* the layout, so
 * it propagates past this boundary to the root 404 — which is what we want. A dark
 * dashboard should look like the route doesn't exist, not serve a branded admin page.
 *
 * Server component: no client hooks, nothing to recover from.
 */

import { SearchX } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function AdminNotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <SearchX className="size-5" />
            </span>
            <div className="space-y-1">
              <CardTitle>Not found</CardTitle>
              <p className="text-sm text-muted-foreground">
                We couldn&apos;t find that record. It may have been deleted, or
                the link may be wrong.
              </p>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <Button variant="outline" render={<Link href="/admin" />}>
            Back to overview
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
