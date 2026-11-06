"use client";

import {
  EmbeddedCheckout,
  EmbeddedCheckoutProvider,
} from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import type { PaidAdOffer } from "@/lib/marketing/ad-offer";
import type { AdCheckoutMode } from "@/lib/marketing/ad-page-access";

export function AdCheckoutForm({
  offer,
  token,
  prefill,
  checkoutMode = "test",
}: {
  offer: PaidAdOffer;
  token?: string;
  prefill?: { name: string; email: string; phone: string };
  checkoutMode?: AdCheckoutMode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [consent, setConsent] = useState(false);
  const [clientSecret, setClientSecret] = useState("");
  const [publishableKey, setPublishableKey] = useState("");
  const stripe = useMemo(
    () => (publishableKey ? loadStripe(publishableKey) : null),
    [publishableKey],
  );
  const price = offer === "guided_149" ? "£149" : "£49";

  async function start() {
    if (busy || clientSecret) return;
    if (!token && !consent) {
      setError("Please tick the consent box before continuing.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/ad-checkout/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ offer, ...(token ? { token } : { consent }) }),
      });
      const result = (await response.json()) as {
        clientSecret?: string;
        publishableKey?: string;
        error?: string;
      };
      if (!response.ok || !result.clientSecret || !result.publishableKey)
        throw new Error(
          result.error ?? "We couldn't start checkout. Please try again.",
        );
      setClientSecret(result.clientSecret);
      setPublishableKey(result.publishableKey);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "We couldn't start checkout. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {!clientSecret && (
        <div className="space-y-5">
          <p className="text-sm text-muted-foreground">
            {token
              ? "Your details are ready. Pay to open the next step of your case."
              : "Enter your name, email and mobile in the secure Stripe form after you continue."}
          </p>
          {!token && (
            <div className="flex items-start gap-3 text-sm leading-relaxed text-muted-foreground">
              <Checkbox
                id="ad-consent"
                className="mt-1"
                checked={consent}
                onCheckedChange={(value) => setConsent(value === true)}
              />
              <label htmlFor="ad-consent">{WEB_CONSENT_STATEMENT.text}</label>
            </div>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <Button
            className="h-12 w-full font-semibold"
            disabled={busy}
            onClick={start}
            type="button"
          >
            {busy ? "Opening payment…" : `Continue to pay ${price}`}
          </Button>
        </div>
      )}
      {clientSecret && prefill && (
        <div className="mb-5 rounded-xl border border-border bg-muted/40 p-4 text-sm">
          <p className="font-semibold">Your details are ready</p>
          <p className="mt-1 text-muted-foreground">
            {prefill.name} · {prefill.email} · {prefill.phone}
          </p>
        </div>
      )}
      {clientSecret && stripe && (
        <EmbeddedCheckoutProvider stripe={stripe} options={{ clientSecret }}>
          <EmbeddedCheckout />
        </EmbeddedCheckoutProvider>
      )}
      <p className="mt-5 text-center text-xs text-muted-foreground">
        {checkoutMode === "live"
          ? "Your card payment is processed securely by Stripe."
          : "Stripe test payment. No real money is taken in this preview."}
      </p>
    </div>
  );
}
