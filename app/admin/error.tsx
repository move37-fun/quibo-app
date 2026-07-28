"use client";

/**
 * Admin error boundary — the fallback for any uncaught throw while rendering an
 * /admin page or its children.
 *
 * Why it exists: the admin data layer is throw-on-failure by design — every read in
 * lib/admin/data.ts throws on a Supabase error, and every record view calls straight
 * into it. Without a boundary, one Supabase hiccup (or a not-yet-migrated table)
 * replaced the entire page with Next's raw error screen: no sidebar, no way back, no
 * visible reference to quote. Because this file sits in the same segment as
 * layout.tsx, Next renders it as that layout's CHILD, so the sidebar, breadcrumb and
 * admin light/dark theme all survive.
 *
 * Known gap, not an oversight: a segment's error.tsx never wraps its own layout, so
 * throws from app/admin/layout.tsx itself (requireAdmin → Supabase auth) bubble past
 * this to the root, which has no boundary. Closing that needs an app-wide boundary —
 * deliberately out of scope, since it would change the customer site's error UX too.
 */

import { RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();

  // Server-side throws are already in the Workers log; this covers client-render
  // throws and puts the digest in the browser console next to any stack trace.
  useEffect(() => {
    console.error("admin route error", error);
  }, [error]);

  /**
   * Recover by re-running the server render, not merely by clearing the boundary.
   * Every admin page is an async server component (`dynamic = "force-dynamic"`), so a
   * bare `reset()` re-renders the SAME failed payload and lands straight back here.
   * `router.refresh()` + `reset()` in one transition is exactly what Next's own
   * `unstable_retry` prop does internally — reproduced with stable APIs so we don't
   * depend on an `unstable_`-prefixed name. Do not "simplify" this to `reset()`.
   */
  function retry() {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <TriangleAlert className="size-5" />
            </span>
            <div className="space-y-1">
              <CardTitle>Something went wrong</CardTitle>
              <p className="text-sm text-muted-foreground">
                This page failed to load. Nothing was changed — retrying is
                safe.
              </p>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {/*
            Digest and message are mutually exclusive on purpose. A server throw
            carries a `digest` and, in production, a generic placeholder message — the
            digest is the only useful half, and it's what ties a staff report to a
            Cloudflare Workers log entry. A client-render throw has no digest but a
            real message. In development neither line matters much: Next's dev overlay
            already shows the full error and stack on top of this card.
          */}
          {error.digest ? (
            <p className="text-sm text-muted-foreground">
              Quote this reference when reporting it:{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                {error.digest}
              </code>
            </p>
          ) : error.message ? (
            <p className="rounded-lg bg-muted px-3 py-2 font-mono text-xs break-words text-muted-foreground">
              {error.message}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={retry}>
              <RotateCcw />
              Try again
            </Button>
            <Button variant="outline" render={<Link href="/admin" />}>
              Back to overview
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
