"use client";

/**
 * What happens after a subbie uploads — shown in place of the upload form on success.
 *
 * WHY THIS EXISTS. The upload page was a cul-de-sac: its only route onward was one line
 * of small print offering to "follow your claim without this link", which reads as a
 * convenience for tracking rather than the next step. A Facebook lead therefore uploaded
 * and stopped — over 1,000 site visits in the last campaign produced 28 leads and exactly
 * ONE document submission — and the payment rail, which is live and sits behind
 * /dashboard, was never reached. This panel is the deliberate join between the two.
 *
 * The published price is a flat £99, regardless of refund size. Keep this in
 * step with the homepage FAQ, Terms, trust strip, and estimate capture copy.
 * The payment close separately shows the amount saved on the customer's mandate.
 *
 * VALUE BEFORE PRICE, on purpose: the three steps say what the subbie gets before the fee
 * is named, and the fee is named with its trigger ("only when your return is ready") so
 * the card step later confirms something already understood rather than surprising them.
 * That wording is deliberately in step with CardMandateForm's mandate sentence and
 * app/terms/page.tsx's "When we charge" section, both of which name the trigger as "once
 * we hand you your completed return to file with HMRC" — if this drifts from those, this
 * is the wording to fix, not theirs.
 *
 * A BUTTON, NOT A LINK TO /signup. Their account already exists — created by whichever
 * path captured them: the Facebook lead-form intake (lib/lead-form/intake.ts) or, since
 * 7 Sep 2026, the calculator's own web capture (lib/leads/provision.ts, from
 * app/api/leads). Both go through lib/auth/customer-account.ts. The address is one we
 * already hold, so there is nothing for them to type. Pressing this calls POST
 * /api/upload/sign-in-link, which emails a fresh magic link to that address on demand
 * (a link minted at intake or capture would be dead — Supabase magic links expire in
 * about an hour, and subbies reply in days).
 *
 * THE JUNK-FOLDER SENTENCE IS LOAD-BEARING, NOT POLITENESS. Quibo's auth mail passes SPF,
 * DKIM and DMARC and Outlook still junks it (SCL 5) — rewriting the content did not move
 * that. SendGrid click tracking was a suspect in the August 2026 probe; keep link
 * tracking off when changing SMTP providers too. Hotmail/Outlook addresses are
 * common among subbies, so this is the likeliest silent failure in the whole journey; the
 * sent state names the folder explicitly and shows the masked address so someone who gave
 * a wrong or stale one can tell immediately, rather than waiting on mail that never comes.
 *
 * THE BUTTON IS GATED ON `accountsEnabled`, THE STEPS AND FEE ARE NOT. When the customer
 * dashboard is dark, /auth/callback and /dashboard both notFound() — a "See my refund"
 * button would still send a genuine magic-link email whose destination doesn't exist,
 * which is a worse dead end than the footnote this panel replaced (an active, sent promise
 * rather than a page with no next step). So the three steps and the fee stand unconditionally
 * — they are true regardless of dashboard state — and only the CTA and its sent/rate-limited
 * states are swapped for an honest "we'll be in touch" line. See app/api/upload/sign-in-link's
 * OWN gate on the same flag: this is a courtesy against clicking a dead button, not the
 * control — a direct POST to that route is refused server-side regardless of this prop.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { QUIBO_FEE_AMOUNT } from "@/config/billing";
import { formatGBP } from "@/lib/format";

// Local send-state machine. "sent" carries the masked address the route returned
// (nullable — an unknown token or a lead with no email on file gets the same
// non-distinguishing { ok: true, maskedEmail: null } shape, by design, so this
// state has to render sensibly with nothing to show).
type SendState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; maskedEmail: string | null }
  | { kind: "rateLimited" }
  | { kind: "error" };

export function NextStepsPanel({
  token,
  accountsEnabled = false,
}: {
  token: string;
  /**
   * Whether the customer dashboard (and its sign-in surface) exists in this
   * environment. Evaluated SERVER-side in app/upload/[token]/page.tsx
   * (CUSTOMER_DASHBOARD_ENABLED) and prop-drilled through CisUploadForm, exactly
   * like LoginForm's own `accountsEnabled` — never read from client env.
   *
   * Absent/false ⇒ no button at all: pressing "See my refund" would send a real
   * email pointing at a route that 404s, which is worse than not offering it.
   */
  accountsEnabled?: boolean;
}) {
  const [state, setState] = useState<SendState>({ kind: "idle" });

  // The one place this fires — POSTs the opaque token (no PII) and reads back
  // either a masked address to show, a rate-limit signal, or a generic failure.
  async function requestLink() {
    setState({ kind: "sending" });
    try {
      const res = await fetch("/api/upload/sign-in-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: string;
        maskedEmail?: string | null;
      };
      // Checked BEFORE `!json.ok`, load-bearing: the cap clears itself within the hour, and
      // a generic failure would send someone to support for something that fixes itself.
      if (json.error === "rate_limited") {
        setState({ kind: "rateLimited" });
        return;
      }
      if (!json.ok) {
        setState({ kind: "error" });
        return;
      }
      setState({ kind: "sent", maskedEmail: json.maskedEmail ?? null });
    } catch {
      setState({ kind: "error" });
    }
  }

  return (
    <div className="border-border bg-card rounded-3xl border p-8 shadow-sm shadow-black/5">
      <h2 className="text-xl font-bold">
        Got them. Here&apos;s what happens next
      </h2>
      <ol className="text-muted-foreground mt-5 space-y-3 text-sm">
        <li>
          <span className="text-foreground font-semibold">
            1. We check your documents.
          </span>{" "}
          We read your CIS and bank statements and work out what you can claim
          back.
        </li>
        <li>
          <span className="text-foreground font-semibold">
            2. You answer a few questions.
          </span>{" "}
          A handful of things only you know: your van, materials.
        </li>
        <li>
          <span className="text-foreground font-semibold">
            3. You approve your figure.
          </span>{" "}
          We prepare your return, you check it, and you file it with HMRC
          yourself.
        </li>
      </ol>

      {/* PERSISTENCE, STATED (campaign-3 decision 4). Rich, 00:37:30: "at no point
          during this entire process has anyone actually had to log into anything. So
          they might think, 'if I come back will this still be there?'" This panel is
          where that doubt lands — they have just handed over documents and are being
          told to wait. The 90 days is real (UPLOAD_TOKEN_TTL_HOURS, 2160h in
          config/uploads.ts) and the same link returns here, so nothing has to be kept
          open and nothing has to be sent twice. Said BEFORE the fee, deliberately:
          this panel names the price next, and reassurance after a price reads as a
          sales close rather than an answer. */}
      <p className="text-muted-foreground mt-5 text-sm">
        Your documents are saved against your claim, and the link we sent you
        stays live for 90 days, so you can come back any time, with nothing to
        keep open and nothing to send twice.
      </p>

      {/* Name the flat fee and payment trigger before the saved-card step. */}
      <p className="text-muted-foreground mt-5 text-sm">
        It costs a flat {formatGBP(QUIBO_FEE_AMOUNT / 100)}, regardless of your
        refund amount, and we only take it when you confirm payment. We show you
        the exact fee before you pay. After payment succeeds, you can get your
        completed return to file with HMRC yourself.
      </p>

      {!accountsEnabled ? (
        // Dashboard dark: no button, no promise of a destination that doesn't
        // exist.
        <p className="text-muted-foreground mt-6 text-sm">
          We&apos;ll be in touch to take you through the rest. Keep an eye on
          your email, and check your junk folder if you don&apos;t see it.
        </p>
      ) : state.kind === "sent" ? (
        <p className="mt-6 text-sm" role="status">
          {state.maskedEmail ? `Sent to ${state.maskedEmail}. ` : "Sent. "}
          Tap the link in that email to see your refund.{" "}
          {/* Named explicitly, not as politeness: Outlook junks our auth mail
              at SCL 5 despite SPF/DKIM/DMARC passing, and this is the likeliest
              silent failure in the whole journey without this line. */}
          <strong>Can&apos;t see it? Check your junk folder.</strong>
        </p>
      ) : state.kind === "rateLimited" ? (
        <p className="mt-6 text-sm" role="status">
          We&apos;ve sent a few of these just now. Give it a minute and try
          again.
        </p>
      ) : (
        <>
          <Button
            type="button"
            onClick={() => void requestLink()}
            disabled={state.kind === "sending"}
            className="mt-6 w-auto"
          >
            {state.kind === "sending" ? "Sending…" : "See my refund"}
          </Button>
          {state.kind === "error" && (
            <p
              className="text-destructive mt-3 text-sm font-medium"
              role="alert"
            >
              Something went wrong. Please try again.
            </p>
          )}
        </>
      )}
    </div>
  );
}
