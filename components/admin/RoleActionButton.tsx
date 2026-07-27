"use client";

/**
 * Per-row role control on /admin/admins: promote a user to admin, or revoke an
 * admin's access back to `user`.
 *
 * Revoking uses the same inline two-step confirm as the WhatsApp composer rather
 * than a modal — it is the destructive direction, and the pattern already exists in
 * this dashboard. Promoting is a single click.
 *
 * `disabledReason`, when set, renders the control as inert explanatory text. It
 * MIRRORS the server guards (self-demotion, last admin) purely for affordance —
 * setProfileRole enforces them regardless, so a hand-rolled POST gains nothing.
 */

import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import type { AppRole } from "@/config/admin";

export function RoleActionButton({
  profileId,
  currentRole,
  disabledReason,
}: {
  profileId: string;
  currentRole: AppRole;
  /** Why this row can't be changed, or null when it can. */
  disabledReason?: string | null;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const isAdmin = currentRole === "admin";
  const nextRole: AppRole = isAdmin ? "user" : "admin";

  if (disabledReason) {
    return (
      <span className="text-xs text-muted-foreground">{disabledReason}</span>
    );
  }

  async function apply() {
    setPending(true);
    setError(null);
    const res = await fetch("/api/admin/role", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: profileId, role: nextRole }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;
    setPending(false);
    setConfirming(false);

    if (res.ok && data?.ok) {
      router.refresh();
    } else {
      setError(data?.error ?? "Could not change the role.");
    }
  }

  return (
    <div className="flex items-center justify-end gap-2">
      {error ? (
        <span className="text-xs text-destructive" role="alert">
          {error}
        </span>
      ) : null}

      {isAdmin && confirming ? (
        <>
          <span className="text-xs text-muted-foreground">Remove access?</span>
          <Button
            size="sm"
            variant="destructive"
            disabled={pending}
            onClick={apply}
          >
            {pending ? "Removing…" : "Confirm"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </Button>
        </>
      ) : (
        <Button
          size="sm"
          variant={isAdmin ? "outline" : "default"}
          disabled={pending}
          onClick={() => (isAdmin ? setConfirming(true) : apply())}
        >
          {pending ? "Saving…" : isAdmin ? "Remove admin" : "Make admin"}
        </Button>
      )}
    </div>
  );
}
