"use client";

/**
 * TOTP enrolment and removal for a customer.
 *
 * Three states in one component — nothing enrolled (offer setup), mid-enrolment
 * (QR + manual key + confirm), enrolled (list + remove) — because they are one
 * conversation with the customer, and splitting them would mean lifting the
 * in-progress factor id into a parent that has no other use for it.
 *
 * THE LOCKOUT WARNING IS NOT BOILERPLATE. Supabase returns no recovery codes,
 * and customer sign-in here is magic-link only, so there is no password-reset
 * path either: a lost authenticator means an admin has to clear the factor
 * (POST /api/admin/customers/mfa/unenrol). Saying so BEFORE someone commits is
 * the difference between a support request and a person who believes they have
 * lost their tax refund.
 *
 * A SECOND factor is offered rather than required. Registering two authenticator
 * apps is the only self-service recovery Supabase supports, and it is realistic
 * for some subbies and not for most — so it is an option, never a gate.
 *
 * THE MANUAL KEY IS SHOWN BESIDE THE QR on purpose: plenty of subbies browse on
 * the same phone the authenticator app lives on, where there is no second camera
 * to scan with.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { track } from "@/lib/analytics/track";
import { createAuthBrowserClient } from "@/lib/supabase/auth-browser";

interface EnrolledFactor {
  id: string;
  friendly_name?: string;
}

interface PendingEnrolment {
  factorId: string;
  qrCode: string;
  secret: string;
}

export function MfaEnrolment({
  url,
  anonKey,
}: {
  url: string;
  anonKey: string;
}) {
  const [factors, setFactors] = useState<EnrolledFactor[]>([]);
  const [pending, setPending] = useState<PendingEnrolment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const router = useRouter();

  const client = useCallback(
    () => createAuthBrowserClient(url, anonKey),
    [url, anonKey],
  );

  const loadFactors = useCallback(async () => {
    const { data } = await client().auth.mfa.listFactors();
    setFactors(data?.totp ?? []);
  }, [client]);

  useEffect(() => {
    void loadFactors();
  }, [loadFactors]);

  async function startEnrolment() {
    setBusy(true);
    setMessage(null);
    const { data, error } = await client().auth.mfa.enroll({
      factorType: "totp",
      friendlyName: `Authenticator ${factors.length + 1}`,
    });
    setBusy(false);
    if (error || !data) {
      setMessage("We couldn't start setup just now. Please try again.");
      return;
    }
    setPending({
      factorId: data.id,
      qrCode: data.totp.qr_code,
      secret: data.totp.secret,
    });
  }

  async function confirmEnrolment(event: React.FormEvent) {
    event.preventDefault();
    if (!pending) return;
    setBusy(true);
    setMessage(null);
    const { error } = await client().auth.mfa.challengeAndVerify({
      factorId: pending.factorId,
      code: code.trim(),
    });
    setBusy(false);
    if (error) {
      // `pending` is deliberately KEPT: the QR has already been scanned into
      // their app, so a mistyped digit must not force a re-scan.
      setMessage(
        "That code didn't match. Codes change every 30 seconds, so try the one showing now.",
      );
      return;
    }
    setPending(null);
    setCode("");
    void track("mfa_enrolled");
    await loadFactors();
    // The session is now aal2; re-render the server components that gate on it.
    router.refresh();
  }

  async function remove(factorId: string) {
    setBusy(true);
    setMessage(null);
    const { error } = await client().auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (error) {
      setMessage("We couldn't remove that just now. Please try again.");
      return;
    }
    void track("mfa_unenrolled");
    await loadFactors();
    router.refresh();
  }

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          Two-step sign-in
        </h1>
        <p className="text-sm text-muted-foreground">
          Add a code from an authenticator app on top of your email link. It
          means an email in the wrong hands isn&apos;t enough on its own to open
          your claim.
        </p>
        {/* This paragraph IS the recovery policy, so the route it names has to
            be one the reader can take from here. There are no printable backup
            codes, which makes a human the only path back, and the challenge
            screen carries the same link for someone already locked out. */}
        <p className="text-sm text-muted-foreground">
          If you lose access to your authenticator app,{" "}
          <Link href="/contact" className="underline">
            get in touch
          </Link>
          . We&apos;ll check who you are and reset it. There are no printable
          backup codes, so the other option is adding a second app on a
          different device.
        </p>
      </div>

      {factors.length > 0 ? (
        <ul className="space-y-3">
          {factors.map((factor) => (
            <li
              key={factor.id}
              className="flex items-center justify-between gap-4 rounded-lg border p-4"
            >
              <span className="text-sm">
                {factor.friendly_name ?? "Authenticator app"}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void remove(factor.id)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {pending ? (
        <form onSubmit={confirmEnrolment} className="space-y-4">
          <p className="text-sm">
            Scan this with your authenticator app, then enter the code it shows.
          </p>
          {/* Supabase builds this SVG locally from the enrol response — it is
              not fetched from anywhere, so there is no third-party request. */}
          <div
            className="max-w-[200px]"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG generated locally by the Supabase SDK from the enrol response
            dangerouslySetInnerHTML={{ __html: pending.qrCode }}
          />
          <p className="text-sm text-muted-foreground">
            Can&apos;t scan it? Enter this key by hand:{" "}
            <code className="font-mono">{pending.secret}</code>
          </p>
          <div className="space-y-2">
            <Label htmlFor="enrol-code">6-digit code</Label>
            <Input
              id="enrol-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy || code.trim().length < 6}>
            {busy ? "Checking…" : "Confirm"}
          </Button>
        </form>
      ) : (
        <Button
          type="button"
          disabled={busy}
          onClick={() => void startEnrolment()}
        >
          {factors.length > 0
            ? "Set up another app"
            : "Set up two-step sign-in"}
        </Button>
      )}

      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
    </div>
  );
}
