"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { Trade } from "@/config/trades";

/**
 * Screen 4 — the confirmation shown once the lead is captured.
 *
 * Presentational only: the container owns every `setStep`, and `lead_captured` has
 * already fired in the capture step by the time this renders. Nothing here may call
 * `track()`.
 *
 * Deliberately NOT built on the registry's `Item`: this is a confirmation panel with a
 * single follow-on action, not a list of them. `Item` earns its place in the box guide,
 * where each row genuinely has a title, a figure, a description and an action.
 */
function DoneStep({
  trade,
  onFileHelp,
  onAccountPrompt,
  accountsEnabled = false,
}: {
  trade: Trade;
  /** Opt into the (future) guided HMRC self-assessment help step. */
  onFileHelp: () => void;
  /**
   * The subbie took the account link. Reported to the container, which owns every
   * `track()` call — this file may not make one (see the module doc above), and the
   * payload needs the trade/town this component never receives.
   */
  onAccountPrompt?: () => void;
  /**
   * Whether self-serve accounts exist yet. Evaluated SERVER-side in page.tsx
   * (CUSTOMER_DASHBOARD_ENABLED) and prop-drilled, exactly like
   * `paperPostEnabled` — never read from client env.
   *
   * Absent/false ⇒ no account link at all, because /signup 404s and the whole
   * dashboard behind it is dark.
   */
  accountsEnabled?: boolean;
}) {
  return (
    <div className="text-center">
      {/* Decorative — aria-hidden, since the heading below carries the message. */}
      <div className="bg-primary text-primary-foreground mx-auto flex h-14 w-14 items-center justify-center rounded-full">
        <Check aria-hidden className="size-7" strokeWidth={3} />
      </div>
      {/* "You're on the list" is mailing-list language and promises nothing, at
          the single most fragile point in the journey — the last campaign lost 29
          of 30 leads after the click, and this is the screen they were left on.
          The replacement promises the one thing the subbie came for: his number. */}
      <h2 className="mt-4 text-2xl font-bold">
        Got it — we&apos;ll come back with your number
      </h2>
      <p className="text-muted-foreground mt-2 text-sm">
        We&apos;ll be in touch to confirm exactly what you&apos;re owed as a{" "}
        {trade.name}. Keep your CIS statements handy — they speed things up. If
        you don&apos;t hear from us, check your spam folder.
      </p>

      {/* PERSISTENCE, STATED (campaign-3 decision 4) — and deliberately WEAKER than
          the same promise on the estimate and upload pages, because this surface has
          less to promise.

          ⚠️ THIS PATH HAS NO ACCOUNT YET, so it must not say the account already
          exists. `createCustomerAccount` has exactly ONE call site —
          lib/lead-form/intake.ts, the Facebook lead-form path — so the spec's "the
          account already exists, this is a matter of telling the subbie" is true of a
          WhatsApp lead and FALSE here: a cold web visitor who captured through the
          calculator has a `leads` row and nothing more. Telling them their account is
          ready would send them to /signup to create the account we just said they had.

          NOR IS THERE A 90-DAY LINK HERE. The upload token is minted at lead-form
          intake, not at web capture, so the durable thing this visitor actually has is
          their details on file — which is what the sentence claims, and no more. What
          brings them back is the account link below.

          The calculator's own step/figure state is NOT durable either: resume.ts keeps
          it in sessionStorage, "gone when the tab closes", so "your progress is saved"
          would be plainly false about the thing this screen is the end of. */}
      <p className="text-muted-foreground mt-2 text-sm">
        Your details are safe with us — you won&apos;t need to fill any of that
        in again.
      </p>

      {/*
        The hand-off from an anonymous estimate to an account — the start of the
        self-serve journey, and previously missing entirely: nothing on this
        screen mentioned an account, so /signup was reachable only by typing the
        URL.

        Held back deliberately until a signed-in customer had somewhere to send
        their statements. Offering an account before that shipped would have
        delivered someone to a dashboard with no upload surface, which is the
        dead end the whole journey pass exists to remove.

        Says what the account is FOR rather than "sign up": on this screen the
        subbie has just been told we will be in touch, so an unexplained account
        link reads as another marketing step rather than the way to send us the
        documents that decide their refund.
      */}
      {accountsEnabled && (
        <Button
          variant="subtle-link"
          className="w-full mt-3"
          // Reported on the CLICK, before /signup loads, so this measures intent to
          // register rather than a completed signup. The event survives the
          // navigation because the tracker POSTs with `keepalive`.
          onClick={onAccountPrompt}
          render={<Link href="/signup" />}
        >
          Create an account to send your statements →
        </Button>
      )}

      <Button
        variant="subtle-link"
        onClick={onFileHelp}
        className="w-full mt-3"
      >
        Help me file my return →
      </Button>
    </div>
  );
}

export { DoneStep };
