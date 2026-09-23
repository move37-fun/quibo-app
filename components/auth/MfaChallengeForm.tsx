"use client";

/**
 * The second-factor challenge. Rendered only when the gate says `challenge` —
 * i.e. this customer holds a verified factor and the session is still at aal1.
 *
 * IT RUNS ON THE BROWSER CLIENT ON PURPOSE. challengeAndVerify rewrites the
 * session with an aal2 token, and it has to be the cookie the BROWSER holds,
 * because that is what the server reads on the next request. This is the same
 * mechanism LoginForm already relies on for the magic-link session.
 *
 * The factor id is looked up here rather than threaded down as a prop: the
 * server already knows the customer is enrolled, the id is not secret, and
 * fetching it here keeps the page from carrying one more prop for no gain.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { track } from "@/lib/analytics/track";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

type Status = "idle" | "verifying" | "error";

export function MfaChallengeForm({
  url,
  anonKey,
}: {
  url: string;
  anonKey: string;
}) {
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const router = useRouter();

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setStatus("verifying");
    setMessage(null);

    const supabase = createAuthBrowserClient(url, anonKey);
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const factorId = factors?.totp?.[0]?.id;

    if (!factorId) {
      // Nothing to challenge against, so do NOT call verify — say so instead.
      // Recovery is a human step: Supabase issues no recovery codes, so an
      // admin has to clear the factor (POST /api/admin/customers/mfa/unenrol).
      setStatus("error");
      setMessage(
        "We can't find your authenticator app. Please get in touch and we'll check who you are and get you back in.",
      );
      return;
    }

    const { error } = await supabase.auth.mfa.challengeAndVerify({
      factorId,
      // Trimmed: a pasted code often carries a space, and that must not read
      // as a wrong code.
      code: code.trim(),
    });

    if (error) {
      setStatus("error");
      setMessage(
        "That code didn't match. Codes change every 30 seconds, so try the one showing now.",
      );
      void track("mfa_challenge_failed");
      return;
    }

    // The refreshed aal2 cookie is written; replace() re-renders the dashboard
    // server-side so its gate reads the new level.
    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Enter your code
        </h1>
        <p className="text-sm text-muted-foreground">
          Open your authenticator app and enter the 6-digit code for Quibo.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="mfa-code">6-digit code</Label>
        <Input
          id="mfa-code"
          name="code"
          // Numeric keypad on mobile — most subbies are on a phone.
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </div>
      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
      <Button
        type="submit"
        disabled={status === "verifying" || code.trim().length < 6}
      >
        {status === "verifying" ? "Verifying…" : "Verify"}
      </Button>
      {/* ⛔ THE ONLY WAY OUT OF A REAL LOCKOUT, SO IT IS ALWAYS RENDERED.
          The no-factor branch above tells the customer to "get in touch", and
          recovery genuinely is a human step: Supabase issues no recovery codes,
          so an admin has to clear the factor. Until this link existed there was
          nothing on the screen to press, on the one screen a customer reaches
          when they cannot sign in to their own claim at all.

          Not conditional on `message`: someone whose authenticator is simply
          gone never gets an error to read, because they never submit a code. */}
      <p className="text-sm text-muted-foreground">
        Lost your authenticator app?{" "}
        <Link href="/contact" className="underline">
          Get in touch
        </Link>{" "}
        and we will check who you are and get you back in.
      </p>
    </form>
  );
}
