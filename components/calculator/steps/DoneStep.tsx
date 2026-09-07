"use client";

import { Check } from "lucide-react";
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
   * Absent/false ⇒ no sign-in prompt at all, because the dashboard behind it
   * is dark while CUSTOMER_DASHBOARD_ENABLED is unset.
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

      {/* PERSISTENCE, STATED — and this path can now promise more than it could.
          Web capture creates the auth account and mints the 90-day upload token
          (app/api/leads → lib/leads/provision.ts), so the two prohibitions that
          used to sit here — "THIS PATH HAS NO ACCOUNT YET" and "NOR IS THERE A
          90-DAY LINK HERE" — are both spent.

          What has NOT changed is what the screen may imply. NO SESSION IS MINTED
          AT CAPTURE: signing in still costs a click on an emailed link, because a
          session granted on a typed address would open an existing subbie's claim
          to anyone who knows their email (see the spec, §2.1). So "your account is
          ready" is the strongest true claim here — never "you're signed in".

          And the calculator's own step/figure state is still NOT durable:
          resume.ts keeps it in sessionStorage, "gone when the tab closes", so
          "your progress is saved" would still be false. */}
      <p className="text-muted-foreground mt-2 text-sm">
        Your account is ready and your details are safe with us — you won’t need
        to fill any of that in again.
      </p>

      {/*
        The hand-off from an anonymous estimate into the account, which now already
        exists. It used to point at /signup, which asked the subbie to retype the
        address we had just stored — and, once capture provisions the account, would
        read as creating one they already have.

        ON DEMAND, NOT AT CAPTURE. Nothing was emailed when they submitted: auth
        email is capped at 30/hour project-wide and shared with /login, so a busy
        hour of captures would lock staff out too. A link minted then would also
        be stale by the time anyone clicked it — magic links expire in about an
        hour — so pressing this on demand is the only useful kind.

        TODAY this button only REPORTS the click, via `onAccountPrompt` — it POSTs
        nothing yet. Task 4 wires it to `POST /api/upload/sign-in-link`, which
        needs the upload token this component does not receive; until then the
        click is intent, not a minted link.
      */}
      {accountsEnabled && (
        <Button
          variant="subtle-link"
          className="w-full mt-3"
          onClick={onAccountPrompt}
        >
          Email me a sign-in link →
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
