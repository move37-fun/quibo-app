"use client";

import { type FormEvent, useRef, useState } from "react";
import { WAITLIST_WHATSAPP_NOTICE } from "@/config/consent-statements";
import { normalizeE164 } from "@/lib/admin/phone";

export function WaitlistCapture({
  monthlyPay,
  estimateInputs,
  onBack,
  onDone,
}: {
  monthlyPay: number;
  estimateInputs?: Partial<
    Record<
      "cis" | "materials" | "expenses" | "assetPurchases" | "assetDisposals",
      number
    >
  >;
  onBack: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!normalizeE164(mobile)) {
      setPhoneError("Enter a valid phone number for your WhatsApp link.");
      phoneRef.current?.focus();
      return;
    }
    setPhoneError("");
    setBusy(true);
    setError("");
    try {
      const ref = new URLSearchParams(window.location.search)
        .get("ref")
        ?.slice(0, 120);
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          mobile,
          email,
          monthlyPay,
          estimateInputs,
          ref,
        }),
      });
      if (!response.ok) throw new Error("capture_failed");
      onDone();
    } catch {
      setError(
        "We couldn't save your place. Please check your details and try again.",
      );
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-5"
      aria-label="Join the Quibo waitlist"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            One last step
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">
            Save your place
          </h2>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="text-sm font-medium underline underline-offset-4"
        >
          Edit estimate
        </button>
      </div>
      <p className="rounded-lg bg-primary/10 px-4 py-3 text-sm leading-relaxed">
        Join the waitlist and get{" "}
        <strong>50% off the launch price once pricing is announced.</strong>
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          Full name
          <input
            required
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="mt-2 block h-12 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        <label className="block text-sm font-medium">
          Phone number
          <input
            ref={phoneRef}
            required
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            value={mobile}
            onChange={(event) => {
              setMobile(event.target.value);
              setPhoneError("");
            }}
            aria-invalid={phoneError ? true : undefined}
            aria-describedby={phoneError ? "waitlist-phone-error" : undefined}
            className="mt-2 block h-12 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        {phoneError && (
          <p
            id="waitlist-phone-error"
            role="alert"
            className="text-sm text-destructive"
          >
            {phoneError}
          </p>
        )}
      </div>
      <label className="block text-sm font-medium">
        Email address
        <input
          required
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="mt-2 block h-12 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>
      <p className="text-sm text-muted-foreground">
        Monthly pay after CIS:{" "}
        <strong className="text-foreground">
          £{monthlyPay.toLocaleString("en-GB")}
        </strong>
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {WAITLIST_WHATSAPP_NOTICE.text} Read our{" "}
        <a href="/privacy" className="underline underline-offset-2">
          privacy notice
        </a>{" "}
        and{" "}
        <a href="/cookie-policy" className="underline underline-offset-2">
          cookie notice
        </a>
        .
      </p>
      {error && (
        <p
          ref={errorRef}
          tabIndex={-1}
          role="alert"
          className="text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="flex h-12 w-full items-center justify-center rounded-lg bg-primary px-5 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        {busy ? "Saving your place…" : "Save my place"}
      </button>
      <p className="text-center text-xs text-muted-foreground">
        Free to join. No card or payment now.
      </p>
    </form>
  );
}
