"use client";

/**
 * Keeps a `force-dynamic` admin page current without a manual reload: calls
 * router.refresh() on a timer so the server re-renders and fresh props flow down to the
 * page's children. Renders a small "Live" marker so staff can see the page updates itself
 * and stop reaching for the reload button.
 *
 * POLLING, NOT SUPABASE REALTIME — on purpose. `whatsapp_messages` has RLS on with no
 * policies and revokes anon + authenticated (see its migration), so a browser subscription
 * would first require granting the anon key SELECT on customer message bodies. That breaks
 * the repo invariant that every PII read goes through the server's service-role client.
 * router.refresh() re-runs the existing server render instead, so no new data path — and no
 * new authenticated surface — is created.
 *
 * Client state survives a refresh (React reconciles the same component instances), so a
 * half-typed reply in the composer is not lost when a tick lands.
 */

import { useRouter } from "next/navigation";
import * as React from "react";
import { cn } from "@/lib/utils";

/** Default cadence. Fast enough to feel live for a staff inbox, slow enough that an idle
 *  open tab isn't a meaningful Worker/Supabase cost (each tick is one full page render). */
export const DEFAULT_REFRESH_MS = 15_000;

export function AutoRefresh({
  intervalMs = DEFAULT_REFRESH_MS,
  label = "Live",
  className,
}: {
  intervalMs?: number;
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  // Mirrored into a ref so the interval can read the latest value without being torn down
  // and rebuilt on every transition (which would keep resetting the cadence). Assigned in
  // an effect, never during render, to keep the render pure.
  const pendingRef = React.useRef(false);
  React.useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  React.useEffect(() => {
    const tick = () => {
      // A hidden tab shouldn't cost Worker invocations or Supabase reads.
      if (document.visibilityState !== "visible") return;
      // Skip rather than stack up if the previous refresh is still in flight.
      if (pendingRef.current) return;
      startTransition(() => router.refresh());
    };

    const id = setInterval(tick, intervalMs);
    // Coming back to the tab catches up immediately instead of waiting out a full
    // interval. The `visible` guard above makes the hide half of this event a no-op.
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
    // startTransition is omitted deliberately: useTransition's dispatcher is stable, and
    // listing it makes Biome flag an unnecessary dependency.
  }, [intervalMs, router]);

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs text-muted-foreground",
        className,
      )}
    >
      {/* Decorative: the label already carries the meaning, and a dot that pulses every
          15s would be pure noise to a screen reader. */}
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full transition-colors",
          pending ? "bg-primary" : "bg-muted-foreground/40",
        )}
      />
      {label}
    </span>
  );
}
