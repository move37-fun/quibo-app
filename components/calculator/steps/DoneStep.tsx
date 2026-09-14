"use client";

import { Check } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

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
  onFileHelp,
  onAccountPrompt,
  onSendSignInLink,
  signInLinkState = { kind: "idle" },
  accountsEnabled = false,
  accountReady = false,
  progress,
  leadId,
}: {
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
  /**
   * Identifies the lead so this screen can probe `/api/upload/resume-target` for a
   * still-live upload token and decide which ending to draw: a form back into the
   * tokenised journey when one exists, the sign-in fallback when it does not.
   *
   * Absent (a capture that returned no id) skips the probe and renders the
   * sign-in fallback directly, exactly as `progress` above already treats a
   * missing id — there is nothing to ask the route about.
   */
  leadId?: string | null;
}) {
  // Which ending to draw. `null` while the probe is in flight: we render neither
  // ending rather than flashing the wrong one first.
  const [hasToken, setHasToken] = useState<boolean | null>(null);

  useEffect(() => {
    if (!leadId) {
      // Nothing to ask the route about — same fallback as a probe that resolved
      // to no token.
      setHasToken(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/upload/resume-target", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ leadId }),
        });
        const body = (await response.json()) as { hasToken?: boolean };
        if (!cancelled) setHasToken(body?.hasToken === true);
      } catch {
        // Degrade to the sign-in ending, never to no ending at all: this
        // screen used to render nothing after the token was lost, which is
        // the defect this probe exists to fix, so a failed read must still
        // land somewhere useful.
        if (!cancelled) setHasToken(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [leadId]);

  return (
    <div className="text-center">
      {/* Decorative — aria-hidden, since the heading below carries the message. */}
      <div className="bg-primary text-primary-foreground mx-auto flex h-14 w-14 items-center justify-center rounded-full">
        <Check aria-hidden className="size-7" strokeWidth={3} />
      </div>
      {/* Task 6 (14 Sep 2026): a real subbie hit this screen after the back arrow
          dropped him out of the tokenised journey and could not tell what to do
          next. The old copy ("We'll come back with your number", "keep your CIS
          statements handy") was written for the lead-capture moment and read as a
          dead end once documents are actually being processed.

          ⚠️ THIS COPY MUST BE TRUE IN EVERY STATE, INCLUDING ZERO UPLOADS — a
          first draft here claimed "we are reading your statements now", but two
          ordinary paths reach this screen having sent nothing at all: skipping
          both upload steps (two clicks, no files), and a capture that returned no
          lead id (onCaptured sends it straight here). Stating a document-reading
          claim as fact in those states is the exact kind of false promise
          "still does not claim the calculator progress is saved" (below) exists
          to prevent, so the actual reading claim lives ONLY in ParseProgressList,
          which renders nothing unless a batch genuinely exists (`hasBank`/`cis`
          gates) — never here.

          Also dropped: "come back to this page any time". False for the same
          reason "keep this tab open" is banned — resume.ts keeps the step and
          lead id in sessionStorage, so closing the tab loses this screen and the
          resume CTA with it.

          APOSTROPHES ARE THE LITERAL ’ THROUGHOUT THIS FILE, not `&apos;` — see
          .claude/rules/design-system.md and test/jsx-entity-whitespace.test.ts.
          This new copy has none, so it does not touch that trap either way. */}
      <h2 className="mt-4 text-2xl font-bold">Got it, we have your details</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        We will work out exactly what you are owed as a subcontractor. If
        anything needs a decision only you can make, we will come and ask you.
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

      {/* THE PRIMARY WAY ONWARD, drawn as soon as the probe confirms a token still
          exists. This is what the back-arrow trap this task fixes was missing
          entirely: without it, a subbie who backed out of the tokenised journey
          landed on this screen with no working control at all.

          A REAL FORM POST, not a fetch and not a Link. `/upload/resume` answers
          303 with the token in the `Location` header, so only a browser
          DOCUMENT navigation can follow it without the token ever entering
          JavaScript — the credential this whole tokenised design keeps out of
          client-side reach. No `to` field: this ending sends a subbie back to
          the upload page, which is the route's default when `to` is absent. */}
      {hasToken === true && (
        <form action="/upload/resume" method="post" className="mt-3">
          <input type="hidden" name="leadId" value={leadId ?? ""} />
          <Button type="submit">Pick up where you left off</Button>
        </form>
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

        GATED ON `hasToken === false` TOO (Task 6): this is the ending's
        FALLBACK path, drawn once the probe above has confirmed there is no
        token to resume with. Without that gate a subbie whose token still
        works would see this AND the resume form above at once — two CTAs
        answering "what do I do now", which is the exact confusion this task
        exists to remove.
      */}
      {hasToken === false &&
        accountsEnabled &&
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
            {/* Spec §3: with no token, this is the PRIMARY action for this
                ending, not a recovery tool off to the side — a real subbie's
                complaint about the pre-fix screen was literally "not a yellow
                one". Default (filled, amber) variant, and a sentence naming
                what pressing it does, since a primary button with no context
                reads as a demand rather than an offer. */}
            <p className="text-muted-foreground mt-3 text-sm">
              We will email you a link that opens your claim.
            </p>
            <Button
              className="w-full mt-2"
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
