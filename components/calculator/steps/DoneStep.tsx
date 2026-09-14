"use client";

import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { type Trade, withArticle } from "@/config/trades";

/**
 * How far the on-demand sign-in link has got.
 *
 * MIRRORS `SendState` in components/upload/NextStepsPanel.tsx deliberately — same
 * route, same outcomes, and the same reason `rateLimited` is its own case rather
 * than folded into `error`: GoTrue caps auth email at 30/hour project-wide and
 * shares it with /login, so "something went wrong" would send a subbie to support
 * over a problem that clears itself within the hour.
 *
 * `sent` carries the masked address, which is NULLABLE. An unknown, expired or
 * revoked token gets the same non-distinguishing `{ ok: true, maskedEmail: null }`
 * as a good one (the route's no-enumeration guarantee), so this state has to render
 * sensibly with nothing to show.
 *
 * Owned by the container, not by this file: the fetch lives with the token.
 */
export type SignInLinkState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; maskedEmail: string | null }
  | { kind: "rateLimited" }
  | { kind: "error" };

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
  onSendSignInLink,
  signInLinkState = { kind: "idle" },
  accountsEnabled = false,
  accountReady = false,
  progress,
}: {
  trade: Trade;
  /** Opt into the (future) guided HMRC self-assessment help step. */
  onFileHelp: () => void;
  /**
   * The subbie took the sign-in-link CTA. Reported to the container, which owns every
   * `track()` call — this file may not make one (see the module doc above), and the
   * payload needs the trade/town this component never receives.
   *
   * CALLED ON A FIRST PRESS ONLY (`signInLinkState` is `idle`), never on the retry
   * that the `rateLimited`/`error` copy invites — see the handler. The state is the
   * container's, so what "first" spans is the container's business: in the
   * calculator it is one session, and a reload lands here with no token and no
   * button at all.
   */
  onAccountPrompt?: () => void;
  /**
   * Mint and email a fresh sign-in link. ABSENT when the capture returned no upload
   * token: that token is the only thing authenticating the route, so with none there
   * is nothing to press and no button is drawn at all. A reload on this screen is
   * exactly that case — the token is a credential and is never persisted — and those
   * subbies sign in from /login instead.
   */
  onSendSignInLink?: () => void;
  /** Drives the button's label and the line beneath it. Defaults to untouched. */
  signInLinkState?: SignInLinkState;
  /**
   * Whether self-serve accounts exist yet. Evaluated SERVER-side in page.tsx
   * (CUSTOMER_DASHBOARD_ENABLED) and prop-drilled, exactly like
   * `paperPostEnabled` — never read from client env.
   *
   * Absent/false ⇒ no sign-in prompt at all, because the dashboard behind it
   * is dark while CUSTOMER_DASHBOARD_ENABLED is unset.
   */
  accountsEnabled?: boolean;
  /**
   * Whether provisioning actually created the account for THIS capture, as reported
   * by the capture response (app/api/leads → lib/leads/provision.ts).
   *
   * Distinct from `accountsEnabled`, which says whether accounts exist as a feature
   * here at all. Defaults to FALSE, which is the honest direction: provisioning is
   * best-effort and never throws, so an unset flag means "we cannot name an account",
   * and this screen may not promise one it cannot name.
   */
  accountReady?: boolean;
  /**
   * "Where is my case, file by file?" — rendered as given, or absent.
   *
   * A SLOT RATHER THAN A LEAD ID, so this file stays presentational (see the module
   * doc): the fetch, the lead id and the failure handling live with whichever
   * component the container passes in (Calculator.tsx currently hands it
   * `ParseProgressList`; the coarse position that `DoneCaseProgress` used to draw
   * here now lives in the `JourneyRailClient` rail at the top of the Card instead).
   *
   * It sits BESIDE the sign-in CTA below, never instead of it. `account_prompt_shown`
   * counts offers that were actually drawn, so a panel that suppressed the button
   * would change the denominator of the gate's conversion rate without changing a
   * test.
   */
  progress?: ReactNode;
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
          The replacement promises the one thing the subbie came for: his number.

          APOSTROPHES ARE THE LITERAL ’ THROUGHOUT THIS FILE, not `&apos;`. These
          two paragraphs used to escape theirs while every other line of copy below
          them did not, so adjacent sentences rendered different glyphs. Literal is
          the direction to standardise in, never the reverse: an entity in a JSX
          text node that opens with a space after an expression and wraps onto a
          second line makes Turbopack drop the leading space and weld two words
          together in live copy, and Vitest cannot reproduce it (esbuild keeps the
          space) — see .claude/rules/design-system.md and
          test/jsx-entity-whitespace.test.ts. Neither node here had that shape, so
          this is consistency rather than a bug fix; re-escaping would still be a
          step towards the bug. */}
      <h2 className="mt-4 text-2xl font-bold">
        Got it. We’ll come back with your number
      </h2>
      <p className="text-muted-foreground mt-2 text-sm">
        We’ll be in touch to confirm exactly what you’re owed as{" "}
        {withArticle(trade.name)}. Keep your CIS statements handy. They speed
        things up. If you don’t hear from us, check your spam folder.
      </p>

      {/* PERSISTENCE, STATED — and only as far as it is TRUE of this capture.
          Web capture creates the auth account and mints the 90-day upload token
          (app/api/leads → lib/leads/provision.ts), so the two prohibitions that
          used to sit here — "THIS PATH HAS NO ACCOUNT YET" and "NOR IS THERE A
          90-DAY LINK HERE" — are both spent.

          BUT PROVISIONING IS BEST-EFFORT, so the account half is CONDITIONAL.
          provisionCapturedLead never throws and reports failure in its result: on
          a GoTrue outage or rate-limit the lead saves, no `auth.users` row exists,
          and the route still returns 201. Claiming "your account is ready" there
          would re-create the very prohibition the retired comment carried, only
          pointing the other way — a screen promising an account that does not
          exist. So the account is named only when `accountReady` says so, and the
          fallback keeps the sentence this screen shipped before accounts existed,
          which is still true either way: the details are stored regardless.

          What has NOT changed is what the screen may imply. NO SESSION IS MINTED
          AT CAPTURE: signing in still costs a click on an emailed link, because a
          session granted on a typed address would open an existing subbie's claim
          to anyone who knows their email (see the spec, §2.1). So "your account is
          ready" is the strongest true claim here — never "you're signed in".

          And the calculator's own step/figure state is still NOT durable:
          resume.ts keeps it in sessionStorage, "gone when the tab closes", so
          "your progress is saved" would still be false. */}
      <p className="text-muted-foreground mt-2 text-sm">
        {accountReady
          ? "Your account is ready and your details are safe with us. You won’t need to fill any of that in again."
          : "Your details are safe with us. You won’t need to fill any of that in again."}
      </p>

      {/* Above the CTAs and below the confirmation: someone reading this screen has
          just handed over documents and wants to know we have them, before they are
          asked to do anything else. Left-aligned inside a centred panel because the
          slot holds a labelled progress list, not a sentence.

          Absent entirely when nothing could be read — the component filling this
          slot returns null on failure, so this renders nothing rather than a panel
          claiming we are still waiting for documents that have arrived. */}
      {progress && (
        <div data-testid="done-progress" className="mt-6 text-left">
          {progress}
        </div>
      )}

      {/*
        The hand-off from an anonymous estimate into the account that capture has
        just created. It used to point at /signup, which asked the subbie to retype
        the address we had just stored — and, now capture provisions the account,
        would read as creating one they already have.

        ON DEMAND, NOT AT CAPTURE. Nothing was emailed when they submitted: auth
        email is capped at 30/hour project-wide and shared with /login, so a busy
        hour of captures would lock staff out too. A link minted then would also
        be stale by the time anyone clicked it — magic links expire in about an
        hour — so pressing this on demand is the only useful kind.

        THREE CONDITIONS, EACH FOR ITS OWN REASON, and any one of them missing is a
        reason to draw nothing rather than a button that cannot work:
          • `accountsEnabled` — with the dashboard dark, /auth/callback and
            /dashboard both 404, so the email would be a real promise to a
            destination that does not exist. The route refuses it server-side too.
          • `accountReady` — with no account, signInWithOtp (shouldCreateUser:
            false) sends nothing while the route still answers `ok: true`, so the
            screen would report "sent" for mail that never left.
          • `onSendSignInLink` — the container withholds the handler when it holds
            no upload token, which is what authenticates the request.

        The press does BOTH things: reports the click (the container fires
        account_prompt_clicked — this file may not call track()) and sends. The
        report is the numerator the once-per-session account_prompt_shown is read
        against, so sending without reporting would leave the gate reading zero.

        BUT ONLY A FIRST PRESS REPORTS — see the `idle` guard on the handler.

        AND IT IS PRESSABLE AT MOST ONCE PER SENT LINK — see the branch below.
      */}
      {accountsEnabled &&
        accountReady &&
        onSendSignInLink &&
        // SENT REPLACES THE BUTTON, exactly as NextStepsPanel does it — and not for
        // tidiness. A second press sends a second auth email against the 30/hour
        // project-wide cap that is shared with staff /login, and double-counts
        // account_prompt_clicked, which is the gate's numerator. The link is in
        // their inbox; the next step is to open it, not to ask again.
        //
        // `rateLimited` and `error` deliberately KEEP the button, because their copy
        // says try again and there is nothing waiting in the inbox to try instead.
        (signInLinkState.kind === "sent" ? (
          <p className="text-muted-foreground mt-3 text-sm" role="status">
            {/* THE JUNK FOLDER IS NAMED ON PURPOSE, as in NextStepsPanel: Quibo's
                auth mail passes SPF, DKIM and DMARC and Outlook still junks it at
                SCL 5, and Hotmail/Outlook addresses are common among subbies. The
                masked address is what lets someone who gave a stale one tell
                immediately rather than waiting on mail that never comes; it is
                nullable, because the route answers the same way for a token it
                will not vouch for. */}
            {signInLinkState.maskedEmail
              ? `Sent to ${signInLinkState.maskedEmail}. `
              : "Sent. "}
            Check your email and tap the link to open your account. Can’t see
            it? Check your junk folder.
          </p>
        ) : (
          <>
            <Button
              variant="subtle-link"
              className="w-full mt-3"
              disabled={signInLinkState.kind === "sending"}
              onClick={() => {
                // REPORTED ON A FIRST PRESS ONLY, and the asymmetry with the send
                // beneath it is the point. `account_prompt_clicked` is the gate's
                // numerator and `account_prompt_shown` — its denominator — fires at
                // most once per calculator session, so counting a retry would let the
                // conversion rate exceed 100%. `rateLimited` and `error` deliberately
                // keep the button and their copy asks the subbie to try again, so a
                // rate-limited hour is our own copy being followed, not a second
                // decision to take the account. The SEND is unconditional: nothing
                // is waiting in the inbox yet, so the retry must actually retry.
                if (signInLinkState.kind === "idle") onAccountPrompt?.();
                onSendSignInLink();
              }}
            >
              {signInLinkState.kind === "sending"
                ? "Sending…"
                : "Email me a sign-in link →"}
            </Button>
            {signInLinkState.kind === "rateLimited" && (
              <p className="text-muted-foreground mt-2 text-sm" role="status">
                We’ve sent a few of these just now. Give it a minute and try
                again.
              </p>
            )}
            {signInLinkState.kind === "error" && (
              <p
                className="text-destructive mt-2 text-sm font-medium"
                role="alert"
              >
                We couldn’t send that just now. Try again in a few minutes.
              </p>
            )}
          </>
        ))}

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
