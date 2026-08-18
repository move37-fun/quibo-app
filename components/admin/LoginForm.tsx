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
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { otpSendErrorMessage } from "@/lib/auth/otp-error";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

type Status = "idle" | "sending" | "sent" | "error";

export function LoginForm({
  url,
  anonKey,
  accountsEnabled,
}: {
  url: string;
  anonKey: string;
  /**
   * Whether self-serve sign-up exists in this environment. Evaluated SERVER-side
   * in app/login/page.tsx (CUSTOMER_DASHBOARD_ENABLED) and prop-drilled, exactly
   * like DoneStep's own `accountsEnabled` — never read from client env.
   *
   * It decides only what an unknown address is TOLD: pointing someone at /signup
   * where that route 404s is the dead end app/login/page.tsx already guards
   * against when it hides its sign-up link.
   */
  accountsEnabled: boolean;
}) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("sending");
    setMessage(null);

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

    if (error) {
      setStatus("error");
      // Shares the rate-limit copy deliberately: the email limit is per PROJECT,
      // so a batch of customer signups can lock a staff member out of this door
      // too — and "check the address" would send them hunting a typo that isn't
      // there.
      //
      // The other branch that matters here is `otp_disabled`, which on THIS form
      // means the address has no account: shouldCreateUser is false, so GoTrue
      // refuses rather than provisioning. It now says so and points at /signup
      // instead of blaming a perfectly good address. That does confirm an
      // account's absence — see otp-error.ts for why it was already observable
      // from the two visibly different outcomes, and why shouldCreateUser: false
      // is still the control doing the real work.
      setMessage(
        otpSendErrorMessage(error, {
          surface: "signin",
          canSignUp: accountsEnabled,
        }),
      );
      return;
    }
    setStatus("sent");
  }

  if (status === "sent") {
    return (
      <div className="space-y-2 text-sm text-muted-foreground" role="status">
        <p className="font-medium text-foreground">Check your email</p>
        <p>
          If <span className="font-medium text-foreground">{email}</span> has
          access, a sign-in link is on its way. Open it on this device.
        </p>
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
