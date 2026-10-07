"use client";

/**
 * Action in the separate Links card above the Documents list on /admin/leads/[id]: mint a tokenised upload link for
 * this lead, to paste into WhatsApp. Replaces a curl against the CIS_OPS_TOKEN endpoint with
 * a button on the page that already shows the lead's record.
 *
 * The minted URL is SHOWN, in a read-only field, rather than copied silently — the same
 * departure from FileLink's rule ("Never embeds the URL in the page source") that
 * LoginLinkButton makes, and for a stronger reason: the admin is about to send this to a
 * customer, so seeing what they're sending matters. Mitigated by scope, not by hiding: the
 * link lives in this component's state only, is never a server-rendered prop, and "Hide"
 * clears it on demand.
 *
 * Never opens the link. Loading /upload/<token> doesn't spend the token — only a completed
 * submission does — but it is no longer a free look: the page now records a `station_viewed`
 * row for this lead, which surfaces in the admin journey counts (lib/admin/journey-counts.ts)
 * as a staff-caused "reached" that never happened on the customer's side. It is also still the
 * customer's page, and an admin landing on a form asking for someone else's UTR is not a thing
 * to invite.
 *
 * `liveLinks` is the honest bit. Nothing dedupes unspent tokens, so every mint leaves
 * another live capability to upload this subbie's tax identity — for 90 days as of the TTL
 * widening (config/uploads.ts), which is what makes the "Revoke live links" control below a
 * safety requirement rather than a nicety. The count of links already outstanding is shown
 * next to it either way.
 */

import { Check, Link2, Link2Off } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type State =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "error"; message: string };

/** Failure copy by server error code — the codes, never the store's human `error` prose. */
function messageFor(code: string | undefined): string {
  switch (code) {
    // Retryable and deliberate: the link was withheld because it couldn't be logged, which
    // is not the same as anything being broken with the lead.
    case "audit_unavailable":
      return "Can't log this. Retry";
    // A deployment problem, not a data one: without BASE_URL there is no absolute link to
    // build, and the store refuses rather than mint a localhost URL that reaches WhatsApp.
    case "not_configured":
      return "BASE_URL isn't set";
    case "not_found":
      return "Lead not found";
    default:
      return "Could not generate a link.";
  }
}

export function UploadLinkButton({
  leadId,
  liveLinks,
}: {
  leadId: string;
  /** Minted links for this lead that are neither used nor expired. */
  liveLinks: number;
}) {
  const router = useRouter();
  const [state, setState] = React.useState<State>({ kind: "idle" });
  const [link, setLink] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [revoking, setRevoking] = React.useState(false);
  const [revokeError, setRevokeError] = React.useState<string | null>(null);

  async function generate() {
    setState({ kind: "pending" });
    try {
      const res = await fetch("/api/admin/cis-documents/link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId }),
      });
      const data = (await res.json().catch(() => null)) as {
        link?: string;
        error?: string;
      } | null;

      if (res.ok && data?.link) {
        setLink(data.link);
        setState({ kind: "idle" });
        // Unlike a login link, this mint inserted a cis_documents row that the surrounding
        // list renders — refresh to show the pending link and its expiry
        // and the updated live count. React preserves this component's state across a
        // refresh, so the URL above stays on screen.
        router.refresh();
        return;
      }
      setState({ kind: "error", message: messageFor(data?.error) });
    } catch {
      setState({ kind: "error", message: messageFor(undefined) });
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (permissions / insecure context); fail quietly — the
      // URL is on screen for the admin to select manually.
    }
  }

  function hide() {
    setLink(null);
    setCopied(false);
  }

  /**
   * Break every live link for this lead. Confirm first — this can invalidate a link a
   * customer already has open in their browser, which is a real interruption to them, not
   * just an admin-side cleanup.
   */
  async function revoke() {
    if (
      !window.confirm(
        "This breaks every live upload link for this lead. If a customer already has one open, it stops working immediately.",
      )
    ) {
      return;
    }
    setRevoking(true);
    setRevokeError(null);
    try {
      const res = await fetch("/api/admin/cis-documents/revoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId }),
      });
      if (!res.ok) {
        setRevokeError("Could not revoke the links.");
        return;
      }
      // A link this session just minted (and is still showing) is now dead too — drop back
      // to the count view rather than leave a revoked link on screen looking usable.
      hide();
      router.refresh();
    } catch {
      setRevokeError("Could not revoke the links.");
    } finally {
      setRevoking(false);
    }
  }

  if (link) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Input
          readOnly
          value={link}
          aria-label="Document upload link"
          onFocus={(e) => e.currentTarget.select()}
          className="w-56 font-mono text-xs"
        />
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          {/* aria-hidden so the accessible name stays plain "Copied". */}
          {copied ? (
            <>
              <Check aria-hidden strokeWidth={3} />
              Copied
            </>
          ) : (
            "Copy"
          )}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={hide}>
          Hide
        </Button>
      </div>
    );
  }

  const pending = state.kind === "pending";

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {state.kind === "error" ? (
        <span className="text-xs text-destructive" role="alert">
          {state.message}
        </span>
      ) : null}
      {revokeError ? (
        <span className="text-xs text-destructive" role="alert">
          {revokeError}
        </span>
      ) : null}
      {liveLinks > 0 ? (
        <>
          <span className="text-xs text-muted-foreground" role="status">
            {liveLinks === 1 ? "1 live link" : `${liveLinks} live links`}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={revoking}
            onClick={revoke}
          >
            <Link2Off />
            {revoking ? "Revoking…" : "Revoke live links"}
          </Button>
        </>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={generate}
      >
        <Link2 />
        {pending ? "Generating…" : "Upload link"}
      </Button>
    </div>
  );
}
