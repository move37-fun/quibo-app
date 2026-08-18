"use client";

/**
 * Customer sign-up — the magic-link form that CREATES an account.
 *
 * THE ONE LINE THAT MATTERS is `shouldCreateUser: true`. It is the whole reason
 * this component exists separately from LoginForm, which pins the same option to
 * `false` so that a stranger typing an address into the staff door gets nothing.
 * Before this form there was no route to a customer account at all: accounts came
 * only from a staff invite (POST /api/admin/invite) or scripts/seed-admins.mjs,
 * so flipping CUSTOMER_DASHBOARD_ENABLED would have exposed a dashboard no real
 * subbie could sign in to.
 *
 * SPLIT RATHER THAN A PROP ON LoginForm, deliberately. `shouldCreateUser` is the
 * difference between "authenticate someone we already know" and "let anyone
 * create an account", and a boolean prop makes that a call-site detail one
 * refactor away from being flipped by accident on the staff surface. Two
 * components, two pages, two gates: /login rides AUTH_SURFACE_ENABLED (staff or
 * customer), /signup rides CUSTOMER_DASHBOARD_ENABLED alone, because there is
 * nothing to sign up FOR when the customer dashboard is dark.
 *
 * WHAT PROVISIONING DOES AND DOES NOT GRANT. The `handle_new_user` trigger
 * creates a profiles row with `role` defaulting to 'user', so self-signup can
 * never mint an admin. /dashboard then binds the session to a case through
 * findAdoptableCases() on the VERIFIED session email — so an address matching no
 * lead lands on the designed "We haven't found a case for you yet" card. Over-
 * provisioning is therefore untidy, not dangerous.
 *
 * ON RATE LIMITING — read before "fixing" its absence. There is no bespoke
 * limiter here on purpose. Supabase/GoTrue already enforces a per-address
 * cooldown and a project-level email rate limit on signInWithOtp, which is the
 * control that actually binds, and an in-Worker counter would be worse than
 * nothing: Workers isolates are ephemeral and numerous, so per-isolate state
 * cannot count anything reliably, and the repo has no KV or D1 binding to hold
 * shared state. The durable answer is a Cloudflare WAF rate-limiting rule on
 * this path, which is console work — tracked as its own task rather than faked
 * in code here.
 *
 * That limit is real and reachable — measured at 30 auth emails per hour for the
 * whole project on 17 Aug 2026 — so when it fires it gets its OWN copy, via
 * lib/auth/otp-error.ts. Telling someone to check an address that is perfectly
 * fine, and to retry when retrying cannot work for an hour, is how a working
 * front door reads as broken.
 *
 * THE SENT CARD'S COOLDOWN IS NOT THAT LIMITER EITHER. The "Send it again"
 * button is held shut for RESEND_COOLDOWN_SECONDS (lib/auth/use-resend-cooldown.ts)
 * so it cannot invite GoTrue's per-address refusal, but that is client state and
 * stops an honest second press, nothing more. Everything above still holds.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { otpSendErrorMessage } from "@/lib/auth/otp-error";
import { resendLabel, useResendCooldown } from "@/lib/auth/use-resend-cooldown";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

type Status = "idle" | "sending" | "sent" | "error";

export function SignupForm({ url, anonKey }: { url: string; anonKey: string }) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const cooldown = useResendCooldown();

  /**
   * The one place this form asks GoTrue for a link — shared by the first send
   * and the resend so `shouldCreateUser` is written once and cannot drift
   * between them. Returns the message to show, or null when the link went out.
   */
  async function sendLink(): Promise<string | null> {
    const supabase = createAuthBrowserClient(url, anonKey);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
        // THE POINT OF THIS COMPONENT. An address we have never seen gets an
        // account and a link, which is what makes the dashboard reachable
        // without a staff member provisioning it by hand first.
        shouldCreateUser: true,
      },
    });
    if (!error) return null;
    // A 429 gets different copy: the ceiling is project-wide, so the address
    // is blameless and a retry cannot succeed until the hour rolls over — and a
    // resend draws on that same pool, which is why it routes through here.
    // "signup" surface: shouldCreateUser is already true here, so an
    // otp_disabled can only mean the project has signups switched off — not
    // "no such account", which would be a loop on this page.
    return otpSendErrorMessage(error, { surface: "signup" });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("sending");
    setMessage(null);

    const failure = await sendLink();

    if (failure) {
      setStatus("error");
      setMessage(failure);
      return;
    }
    // The email that just went out started GoTrue's per-address interval, so the
    // resend begins its wait here rather than on the first press.
    cooldown.start();
    setStatus("sent");
  }

  /**
   * Sends another link to the address already held in state. On failure it shows
   * the message and STAYS on the card: dropping back to the empty form would
   * discard the address and restore the reload-and-retype dead end this button
   * exists to remove.
   */
  async function onResend() {
    setResending(true);
    setResent(false);
    setMessage(null);

    const failure = await sendLink();
    setResending(false);

    if (failure) {
      setMessage(failure);
      return;
    }
    cooldown.start();
    setResent(true);
  }

  if (status === "sent") {
    return (
      <div className="space-y-4 text-sm text-muted-foreground">
        <div className="space-y-2" role="status">
          <p className="font-medium text-foreground">Check your email</p>
          <p>
            We&apos;ve sent a link to{" "}
            <span className="font-medium text-foreground">{email}</span>. Open
            it on this device to finish setting up your account.
          </p>
          {/* Unlike LoginForm's "if that address has access" hedge, this can state
              plainly that a link was sent: on this surface an unknown address is
              the expected case rather than something to neither confirm nor deny,
              so the vaguer wording would only be confusing. Existing-account
              enumeration is unchanged either way — signInWithOtp returns the same
              response whether or not the address was already known. */}
          {resent ? <p>Sent again — it can take a minute to arrive.</p> : null}
        </div>
        {/* Named as the remedy for the actual failure mode: the link is sent and
            silently junked (Outlook does this), so "check your junk folder" is
            the first thing to try and the resend is the second. */}
        <p>Not arrived? Check your junk folder, then try again.</p>
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={onResend}
          disabled={!cooldown.canResend || resending}
        >
          {resending ? "Sending…" : resendLabel(cooldown.secondsLeft)}
        </Button>
        {message ? (
          <p className="text-sm text-destructive" role="alert">
            {message}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="signup-email">Email</Label>
        <Input
          id="signup-email"
          type="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={status === "sending"}
        />
        {/* Says why the address matters. /dashboard matches a case on the
            verified session email, so using the address the claim was started
            with is what surfaces it — otherwise they land on the empty-case
            card and reasonably think we lost their claim. */}
        <p className="text-sm text-muted-foreground">
          Use the same address you gave us when you started your claim.
        </p>
      </div>
      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
      <Button
        type="submit"
        className="w-full"
        disabled={status === "sending" || email.trim().length === 0}
      >
        {status === "sending" ? "Sending link…" : "Create my account"}
      </Button>
    </form>
  );
}
