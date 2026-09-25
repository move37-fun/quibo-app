"use client";

/**
 * Magic-link SIGN-IN form. No passwords — the user enters an email and Supabase
 * emails a one-time link back to /auth/callback. url + anonKey are passed as
 * props from the server (the app reads env at runtime, not build time).
 *
 * Serves BOTH audiences since the sign-in surface was decoupled from the admin
 * flag (config/auth-surface.ts), so its copy is audience-neutral — no "work
 * email", no "internal tool". It still lives under components/admin/ purely for
 * history; nothing about it is admin-specific.
 *
 * `shouldCreateUser: false` IS LOAD-BEARING AND MUST STAY. This is the door
 * staff use, so it authenticates people who already exist (admins invited via
 * the service-role admin API, or seeded users) and gives a stranger's address no
 * link at all. Account CREATION lives on its own surface — components/auth/
 * SignupForm.tsx at /signup, which sets the same option to true and is gated on
 * CUSTOMER_DASHBOARD_ENABLED alone.
 *
 * Do NOT merge the two behind a boolean prop. The option is the entire
 * difference between "authenticate someone we know" and "let anyone create an
 * account", and as a prop it becomes a call-site detail one refactor away from
 * being flipped here by accident. components/auth/SignupForm.test.tsx pins both
 * directions, with this form as the control.
 *
 * THE SENT CARD IS NOT A DEAD END. It offers a resend, held shut for
 * RESEND_COOLDOWN_SECONDS after each send so it cannot invite GoTrue's
 * per-address refusal. Only the countdown is shared with SignupForm
 * (lib/auth/use-resend-cooldown.ts, which holds a number and nothing else) —
 * this form still makes its own signInWithOtp call, for the reason above.
 * components/auth/magic-link-resend.test.tsx pins the resend's option too, since
 * a regression that flipped it on the SECOND press only would survive a review
 * of the first.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { otpSendErrorMessage } from "@/lib/auth/otp-error";
import { resendLabel, useResendCooldown } from "@/lib/auth/use-resend-cooldown";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

type Status = "idle" | "sending" | "sent" | "error";

export function LoginForm({
  url,
  anonKey,
  accountsEnabled,
  staffOnly = false,
}: {
  url: string;
  anonKey: string;
  /**
   * Whether self-serve sign-up exists in this environment. Evaluated SERVER-side
   * in app/login/page.tsx (CUSTOMER_DASHBOARD_ENABLED) and prop-drilled, exactly
   * like NextStepsPanel's own `accountsEnabled` — never read from client env.
   *
   * It decides only what an unknown address is TOLD: pointing someone at /signup
   * where that route 404s is the dead end app/login/page.tsx already guards
   * against when it hides its sign-up link.
   */
  accountsEnabled: boolean;
  /** Production waitlist mode sends through a server-side staff role check. */
  staffOnly?: boolean;
}) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const cooldown = useResendCooldown();

  /**
   * The one place this form asks GoTrue for a link — shared by the first send
   * and the resend so they cannot drift, in particular on `shouldCreateUser`.
   * Returns the message to show, or null when the link went out.
   */
  async function sendLink(): Promise<string | null> {
    if (staffOnly) {
      try {
        const response = await fetch("/api/admin/staff-sign-in", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: email.trim() }),
        });
        return response.ok
          ? null
          : "We couldn't send a link just now. Please try again.";
      } catch {
        return "We couldn't send a link just now. Please try again.";
      }
    }
    const supabase = createAuthBrowserClient(url, anonKey);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        // Land on the callback route, which exchanges the code and role-routes.
        emailRedirectTo: `${window.location.origin}/auth/callback`,
        // Accounts are provisioned deliberately (staff invite, seed script), never
        // by someone typing an address here — so an unknown email gets no link.
        shouldCreateUser: false,
      },
    });
    if (!error) return null;
    // Shares the rate-limit copy deliberately: the email limit is per PROJECT,
    // so a batch of customer signups can lock a staff member out of this door
    // too — and "check the address" would send them hunting a typo that isn't
    // there. A resend draws on that same pool, which is why it routes through
    // here rather than rendering a message of its own.
    //
    // The other branch that matters here is `otp_disabled`, which on THIS form
    // means the address has no account: shouldCreateUser is false, so GoTrue
    // refuses rather than provisioning. It now says so and points at /signup
    // instead of blaming a perfectly good address. That does confirm an
    // account's absence — see otp-error.ts for why it was already observable
    // from the two visibly different outcomes, and why shouldCreateUser: false
    // is still the control doing the real work. It cannot reach the resend: a
    // card is only shown after a link went out, so the account exists by then.
    return otpSendErrorMessage(error, {
      surface: "signin",
      canSignUp: accountsEnabled,
    });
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
            If <span className="font-medium text-foreground">{email}</span> has
            access, a sign-in link is on its way. Open it on this device.
          </p>
          {/* The acknowledgement stays inside the live region, and stays as
              non-committal as the sentence above it: it reports that another
              email was attempted, never that the address has access. */}
          {resent ? <p>Sent again. It can take a minute to arrive.</p> : null}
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
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={status === "sending"}
        />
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
        {status === "sending" ? "Sending link…" : "Email me a sign-in link"}
      </Button>
    </form>
  );
}
