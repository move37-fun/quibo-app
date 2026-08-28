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
 * PRICE COMES FROM CONFIG. INTRODUCTORY_FEE_AMOUNT is £10 and is the ONLY reachable price
 * while PAID_COHORT_ASSIGNMENT_ENABLED is false, so never hardcode a figure and never
 * mention the £49/£99 bands here — no lead can currently be assigned them.
 *
 * VALUE BEFORE PRICE, on purpose: the three steps say what the subbie gets before the fee
 * is named, and the fee is named with its trigger ("only when your return is ready") so
 * the card step later confirms something already understood rather than surprising them.
 * That wording is deliberately in step with CardMandateForm's mandate sentence and
 * app/terms/page.tsx's "When we charge" section, both of which name the trigger as "once
 * we hand you your completed return to file with HMRC" — if this drifts from those, this
 * is the wording to fix, not theirs.
 *
 * A BUTTON, NOT A LINK TO /signup. Their account already exists — created at lead intake
 * (see lib/auth/customer-account.ts) — and the address is one we already hold, so there
 * is nothing for them to type. Pressing this calls POST /api/upload/sign-in-link, which
 * emails a fresh magic link to that address on demand (a link minted at intake would be
 * dead — Supabase magic links expire in about an hour, and subbies reply in days).
 *
 * THE JUNK-FOLDER SENTENCE IS LOAD-BEARING, NOT POLITENESS. Quibo's auth mail passes SPF,
 * DKIM and DMARC and Outlook still junks it (SCL 5) — rewriting the content did not move
 * that, and SendGrid click tracking is the standing suspect. Hotmail/Outlook addresses are
 * common among subbies, so this is the likeliest silent failure in the whole journey; the
 * sent state names the folder explicitly and shows the masked address so someone who gave
 * a wrong or stale one can tell immediately, rather than waiting on mail that never comes.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { INTRODUCTORY_FEE_AMOUNT } from "@/config/billing";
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

export function NextStepsPanel({ token }: { token: string }) {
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
        Got them — here&apos;s what happens next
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
          A handful of things only you know — your van, working from home,
          materials.
        </li>
        <li>
          <span className="text-foreground font-semibold">
            3. You approve your figure.
          </span>{" "}
          We prepare your return, you check it, and you file it with HMRC
          yourself.
        </li>
      </ol>

      {/* Value before price: the fee is named last, with its trigger, so the
          card step later confirms this rather than surprising anyone. Kept in
          step with CardMandateForm's mandate sentence and Terms §3. */}
      <p className="text-muted-foreground mt-5 text-sm">
        It costs {formatGBP(INTRODUCTORY_FEE_AMOUNT / 100)}, and we only take it
        when your return is ready — the moment we hand you the completed return
        to file with HMRC. If we never produce one, you pay nothing.
      </p>

      {state.kind === "sent" ? (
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
          We&apos;ve sent a few of these just now — give it a minute and try
          again.
        </p>
      ) : (
        <>
          <Button
            type="button"
            onClick={() => void requestLink()}
            disabled={state.kind === "sending"}
            size="cta"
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
