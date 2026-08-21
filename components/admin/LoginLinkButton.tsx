"use client";

/**
 * Row action on /admin/admins: mint a single-use sign-in link for one staff profile, for
 * the case where the login email never arrives (new domain, spam filter, SMTP rate limit).
 *
 * The minted URL is SHOWN, in a read-only field, rather than copied silently. That is a
 * deliberate departure from FileLink's rule ("Never embeds the URL in the page source") —
 * the admin is about to paste this into a chat to a colleague, and seeing what they're
 * sending is worth more here than keeping it out of the DOM. The tradeoff is mitigated by
 * scope, not by hiding: the link lives in this component's state only. It is never a
 * server-rendered prop, so router.refresh() can't resurface it, it dies when the component
 * unmounts, and "Hide" clears it on demand.
 *
 * Never opens the link (contrast FileLink, which does): redeeming it here would consume the
 * single-use token and replace the admin's own session with the target's.
 *
 * Deliberately unguarded, unlike RoleActionButton, which disables self-demotion and
 * last-admin. Any row is fair game, including your own and a demoted ex-admin's: the link
 * grants exactly that profile's own role, and a non-admin lands on the empty /dashboard, so
 * it confers nothing the account didn't already have.
 */

import { Check, KeyRound } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type State =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "error"; message: string };

export function LoginLinkButton({ profileId }: { profileId: string }) {
  const [state, setState] = React.useState<State>({ kind: "idle" });
  const [link, setLink] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  async function generate() {
    setState({ kind: "pending" });
    try {
      const res = await fetch("/api/admin/login-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: profileId }),
      });
      const data = (await res.json().catch(() => null)) as {
        link?: string;
        error?: string;
      } | null;

      if (res.ok && data?.link) {
        setLink(data.link);
        setState({ kind: "idle" });
        return;
      }
      // The audit failure gets its own wording: it's retryable and means the link was
      // withheld on purpose, not that anything is broken with the profile.
      setState({
        kind: "error",
        message:
          data?.error === "audit_unavailable"
            ? "Can't log this — retry"
            : "Could not generate a link.",
      });
    } catch {
      setState({ kind: "error", message: "Could not generate a link." });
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

  if (link) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Input
          readOnly
          value={link}
          aria-label="Single-use sign-in link"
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
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={generate}
      >
        <KeyRound />
        {pending ? "Generating…" : "Login link"}
      </Button>
    </div>
  );
}
