"use client";

/**
 * "Continue with Google" — the second door into a session, shared by /login and
 * /signup.
 *
 * ONE COMPONENT FOR BOTH SURFACES ON PURPOSE. OAuth has no
 * `shouldCreateUser` equivalent: Google sign-in ALWAYS provisions an account if
 * the address has none. So the sign-in/sign-up distinction that the magic-link
 * forms enforce simply does not exist on this path, and pretending otherwise by
 * shipping two variants would imply a difference the provider cannot honour.
 * The only thing that differs between the two pages is the label.
 *
 * That is also precisely why Google is worth having: it self-provisions, which
 * is a capability the magic link lacked (LoginForm pins shouldCreateUser:
 * false). It is not merely a convenience duplicate of the link.
 *
 * Rendered only when GOOGLE_AUTH_ENABLED is set — see config/google-auth.ts for
 * why that flag exists (the two console preconditions no deploy can satisfy).
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

export function GoogleButton({
  url,
  anonKey,
  label = "Continue with Google",
}: {
  url: string;
  anonKey: string;
  label?: string;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function onClick() {
    setPending(true);
    setMessage(null);

    const supabase = createAuthBrowserClient(url, anonKey);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        // Supabase handles the Google handshake at its OWN /auth/v1/callback and
        // then bounces here, where the existing PKCE `code` branch completes the
        // session and writes the shared `signed_in` audit row. So this path adds
        // no new session-minting surface — it reuses the one we already have.
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    });

    // On success the browser is navigating away, so `pending` is deliberately
    // left true — resetting it would flash an enabled button mid-redirect.
    if (error) {
      setPending(false);
      setMessage("Could not start Google sign-in. Try the email link instead.");
    }
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={onClick}
        disabled={pending}
      >
        {pending ? "Redirecting…" : label}
      </Button>
      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
    </div>
  );
}
