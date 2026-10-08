"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { useState } from "react";
import { CardMandateForm } from "@/components/billing/CardMandateForm";
import { Button } from "@/components/ui/button";
import {
  QUIBO_STATEMENT_DESCRIPTOR_PREFIX,
  QUIBO_STATEMENT_DESCRIPTOR_SUFFIX,
} from "@/config/billing";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type {
  SecondCheckCode,
  SecondCheckFlag,
} from "@/lib/recompute/second-check";
import type { RecomputeResult } from "@/lib/recompute/types";
import { formatPence } from "@/lib/statement-parse/money";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { AuthorizationSummary } from "./AuthorizationSummary";

/**
 * What `POST /api/dashboard/authorize` reports about the fee.
 *
 * `"none"` means there was no mandate to charge — the case for any environment with
 * billing off, or a lead whose cohort we have not priced (a NULL cohort, which 3 of
 * the 31 live leads carry). `"skipped"` means a mandate existed but the charge gate
 * refused it. It is no longer the ordinary case for the launch cohort: they are
 * priced at £10 and do save a card.
 */
type AuthorizeOutcome = {
  charge: "succeeded" | "processing" | "failed" | "skipped" | "none";
  /** The amount charged, in pence, as stored on the payment row. */
  feePence: number | null;
};

function RefreshingAuthorizationSummary(
  props: ComponentProps<typeof AuthorizationSummary>,
) {
  const router = useRouter();
  return (
    <AuthorizationSummary {...props} onLedgerSaved={() => router.refresh()} />
  );
}

/** Avoid requiring a router when there is no editable ledger to refresh. */
function FlowSummary({
  compact,
  ...props
}: ComponentProps<typeof AuthorizationSummary> & { compact?: boolean }) {
  // The final Form already owns a collapsed calculation explanation.
  if (compact)
    return props.onAuthorize ? (
      <Button className="w-full" onClick={props.onAuthorize}>
        {props.savedFeePence === 9900
          ? "Pay £99 and download my PDF"
          : `Pay ${formatPence(props.savedFeePence ?? 0)} and download my PDF`}
      </Button>
    ) : null;
  return props.ledgerRows && props.ledgerRows.length > 0 ? (
    <RefreshingAuthorizationSummary {...props} />
  ) : (
    <AuthorizationSummary {...props} />
  );
}

/**
 * The thin client bridge around `AuthorizationSummary` — it owns POSTing the
 * authorisation and nothing else, exactly as `LiveQuestionsFlow` does for
 * answers.
 *
 * It sends ONLY a proof of ownership. The figure is recomputed server-side;
 * posting the number back would let a customer authorise any figure they liked,
 * and it would render perfectly everywhere afterwards.
 *
 * ⛔ ONE AUTHORISE STEP, TWO MOUNT POINTS (Stage 4, 16 Sep 2026). The signed-in
 * dashboard mounts this, and so does the tokenised journey's close page. Its
 * whole coupling to a session was the single `leadId` prop, which is now the
 * shared `CaseOwnership` discriminant instead — so the branch order, the
 * second-check acknowledgement, the receipt and the decline notice exist once.
 * A second copy of the component that takes money is the last duplication this
 * product should carry.
 */
export function AuthorizationFlow({
  ownership,
  result,
  applied,
  flags,
  needsCard = false,
  preparedReturnHref = null,
  onwardStepFollows = false,
  alreadyAuthorized = false,
  savedFeePence = null,
  ledgerRows = [],
  ledgerEditable = true,
  payToDownload = false,
  compact = false,
  onCardSaved,
  reviewHref,
  onAuthorized,
  filingDetails,
  onCharge,
}: {
  /**
   * How the caller proves it may authorise this case: a signed-in customer's
   * `{ kind: "session", leadId }`, or the upload link holder's
   * `{ kind: "token", token }`.
   *
   * ⛔ IT IS A CLAIM, NEVER A CREDENTIAL ON ITS OWN. `POST /api/dashboard/authorize`
   * re-derives the lead server-side from whichever member arrives, so nothing
   * this component sends decides which case is authorised.
   */
  ownership: CaseOwnership;
  result: RecomputeResult;
  applied: AppliedAnswers;
  flags: readonly SecondCheckFlag[];
  /**
   * Where to go to prepare the printed return, or null when that flow is dark.
   *
   * Decided SERVER-side (PAPER_POST_FLOW_ENABLED) and passed in, like
   * `needsCard` — this component never reads a flag. Offered only AFTER
   * authorising, because the prepared return is built from the authorised
   * snapshot and the page refuses without one.
   */
  preparedReturnHref?: string | null;
  /**
   * Whether the caller renders the NEXT step of the journey directly beneath
   * this component, rather than leaving the customer to hear from us.
   *
   * ⛔ IT DECIDES A SENTENCE, AND THE SENTENCE WAS FALSE ON ONE MOUNT (fixed 16
   * Sep 2026). The done branch used to say unconditionally that we would "be in
   * touch about signing and posting your return". On the signed-in dashboard
   * that is true: a link is followed and we pick the case up. On the tokenised
   * journey's close it is not — `DeclarationGate` renders immediately below and
   * the identity form after it, and the return is handed over ON THAT PAGE. A
   * subbie who has just pressed "Pay £X and see my form" was being told instead
   * that we would get back to them, which is the same defect as an instruction a
   * screen gives no way to follow.
   *
   * Decided by the CALLER and passed in, exactly like `preparedReturnHref` and
   * `needsCard` — this component never works out what is mounted around it.
   * Defaults false, so the dashboard's wording is untouched by anything here.
   */
  onwardStepFollows?: boolean;
  /**
   * Whether a card must be saved before this customer can authorise. Decided
   * SERVER-side (billing enabled, a priced cohort, no mandate yet) — this component
   * never works out who is chargeable, it is told. Defaults false, so an existing
   * call site that passes nothing keeps the no-card screen.
   */
  needsCard?: boolean;
  /**
   * Whether this lead ALREADY has an authorisation, decided server-side.
   *
   * Starts the flow in its "done" state rather than idle. Without it, a reload
   * re-rendered the authorise button with nothing saying the customer had
   * already authorised and paid — and clicking it took a second fee. The route
   * refuses that independently; this is what stops the screen inviting it.
   *
   * No receipt line comes with it, and that is correct: `outcome` is null on
   * this path, so the done branch shows the plain acknowledgement instead of
   * claiming anything about a card. The charge happened in an earlier request
   * and this render knows nothing about how it went.
   */
  alreadyAuthorized?: boolean;
  /**
   * The fee already resolved onto this person's saved mandate, in pence, or null.
   *
   * Decided SERVER-side and passed in, exactly like `needsCard` — this component
   * never works out who is chargeable or what they pay. The caller reads it off the
   * payment row (`latestMandateForLead(...).amountPence`), which is the SAME row
   * `chargeFilingFee` bills; see `AuthorizationSummary`'s own prop comment for why it
   * must never be re-derived from config.
   *
   * WHY IT EXISTS AT ALL: a customer who already holds a mandate saw NO price at the
   * moment they clicked authorise — which is the moment their card is charged.
   * `CardMandateForm` had shown it when they saved the card, possibly in an earlier
   * session, and the receipt shows it afterwards; in between, at the click that moves
   * the money, there was no figure on screen.
   *
   * Null (the default) renders today's plain authorise button, so this whole prop is
   * inert until a caller supplies it.
   */
  savedFeePence?: number | null;
  /** Resolved payments behind the category-first confirmation totals. */
  ledgerRows?: readonly LedgerRow[];
  /** The Form recap is read-only; corrections live on Questions. */
  ledgerEditable?: boolean;
  /** On the token Form page, a successful charge unlocks the prepared PDF. */
  payToDownload?: boolean;
  /** Payment controls only; the parent supplies its own calculation explanation. */
  compact?: boolean;
  /** Gives the page the exact fee returned by the saved mandate. */
  onCardSaved?: (amountPence: number) => void;
  /** Review surface for group-wide corrections. */
  reviewHref?: string;
  /**
   * Fired once THIS render has successfully authorised, so a parent can reveal
   * the step that follows without a round trip to the server.
   *
   * ⛔ NOT FIRED FOR `alreadyAuthorized`. That is a fact the server already
   * established and the parent already knows; firing here as well would make
   * one prop arrive twice by two routes. It is the seam for "they just pressed
   * the button", nothing more.
   *
   * ⚠️ IT DOES NOT REPLACE THE SERVER-SIDE READ. A parent that revealed its next
   * step on this alone would lose it on reload, which is why the tokenised close
   * derives the same fact from `return_authorizations` and only ORs this in.
   */
  onAuthorized?: () => void;
  /** Checked PDF details for the token close; never logged or persisted. */
  filingDetails?: Record<string, unknown>;
  onCharge?: (charge: AuthorizeOutcome["charge"]) => void;
}) {
  const [state, setState] = useState<
    "idle" | "saving" | "flagged" | "code" | "done" | "failed"
  >(alreadyAuthorized ? "done" : "idle");
  /**
   * The flags the SERVER said fired, when it refused a first attempt.
   *
   * Held separately from the `flags` prop even though they are usually the same
   * list. The prop is what the page rendered; this is what the route recomputed at
   * the moment of the attempt, and it is the set the customer is being asked to
   * confirm. If they ever differ, the customer must be shown the server's.
   */
  const [serverFlags, setServerFlags] = useState<readonly SecondCheckFlag[]>(
    [],
  );
  // Card capture gates the authorise step rather than following it: the charge
  // fires when they authorise, so the mandate has to exist by then.
  const [cardSaved, setCardSaved] = useState(false);
  const [savedPaymentId, setSavedPaymentId] = useState<string | null>(null);
  const [newCardFeePence, setNewCardFeePence] = useState<number | null>(null);
  const amountToPayPence = savedFeePence ?? newCardFeePence;
  // What happened to the money, as reported by the route. Null once authorised
  // means the response body could not be read — the authorisation still stands
  // (the route had already committed it), so this must never downgrade `done`.
  const [outcome, setOutcome] = useState<AuthorizeOutcome | null>(null);
  const [code, setCode] = useState("");
  const [codeNotice, setCodeNotice] = useState<string | null>(null);
  const [codeFallback, setCodeFallback] = useState(false);
  const [requestingCode, setRequestingCode] = useState(false);
  const [unsettledLedgerBatches, setUnsettledLedgerBatches] = useState(0);
  const handleLedgerUnsettledChange = (delta: 1 | -1) =>
    setUnsettledLedgerBatches((current) => Math.max(0, current + delta));

  /**
   * Authorise, optionally confirming the second-check warnings just shown.
   *
   * `acknowledgedFlagCodes` NAMES the codes rather than being a boolean, because the
   * route validates them against the flags it recomputes on the request — see
   * `acknowledgesExactly`. Passing the codes the customer actually saw is what makes
   * their confirmation about THESE figures.
   */
  async function authorize(
    acknowledgedFlagCodes?: readonly SecondCheckCode[],
    presentedCode?: string,
  ) {
    setState("saving");
    try {
      const res = await fetch("/api/dashboard/authorize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The proof, and the acknowledged codes. No figure and no lead id of
        // its own: the route resolves the case from whichever proof arrives.
        body: JSON.stringify({
          ownership,
          ...(savedPaymentId ? { paymentId: savedPaymentId } : {}),
          acknowledgedFlagCodes,
          code: presentedCode,
          ...(filingDetails ? { filingDetails } : {}),
        }),
      });
      if (!res.ok) {
        // A second check fired. Aaron's ruling is that this ASKS rather than
        // refuses, so show the customer what was flagged and let them confirm —
        // this is the one non-failure way this request can come back not-ok.
        const refusal = (await res.json().catch(() => null)) as {
          error?: string;
          flags?: readonly SecondCheckFlag[];
          attemptsRemaining?: number;
        } | null;
        if (
          res.status === 409 &&
          refusal?.error === "second_check_flags" &&
          refusal.flags &&
          refusal.flags.length > 0
        ) {
          setServerFlags(refusal.flags);
          setState("flagged");
          return;
        }
        if (
          res.status === 409 &&
          (refusal?.error === "code_required" ||
            refusal?.error === "code_invalid" ||
            refusal?.error === "code_expired")
        ) {
          setCodeNotice(
            refusal.error === "code_required"
              ? null
              : refusal.error === "code_expired"
                ? "That code has expired. Ask for a new one."
                : `That code was not right. ${refusal.attemptsRemaining ?? 0} tries left.`,
          );
          if (refusal.error !== "code_required") setCode("");
          setState("code");
          return;
        }
        setState("failed");
        return;
      }
      // Read the fee outcome before settling on "done". A parse failure leaves
      // `outcome` null and shows the plain acknowledgement rather than claiming
      // anything about a card.
      const result = (await res
        .json()
        .catch(() => null)) as AuthorizeOutcome | null;
      setOutcome(result);
      if (result) onCharge?.(result.charge);
      setState("done");
      // The authorisation is committed server-side by now, so a parent may
      // safely reveal whatever comes next. Called AFTER the state move, so a
      // parent that re-renders us cannot race the receipt onto the screen.
      onAuthorized?.();
    } catch {
      setState("failed");
    }
  }

  async function requestCode() {
    if (ownership.kind !== "token" || requestingCode) return;

    setRequestingCode(true);
    setCodeNotice(null);
    setCodeFallback(false);
    setCode("");
    try {
      const res = await fetch("/api/upload/authorize-code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: ownership.token }),
      });
      const body = (await res.json().catch(() => null)) as {
        maskedMobile?: string | null;
        fallback?: string;
      } | null;

      if (!res.ok) {
        setCodeNotice("We couldn't send a code just now. Please try again.");
        return;
      }

      if (body?.fallback === "sign_in") {
        const signInResponse = await fetch("/api/upload/sign-in-link", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: ownership.token }),
        });
        if (!signInResponse.ok) {
          setCodeNotice(
            "We couldn't send a sign-in link just now. Please try again.",
          );
          return;
        }
        setCodeFallback(true);
        return;
      }

      setCodeNotice(
        body?.maskedMobile
          ? `We sent a code to ${body.maskedMobile}.`
          : "We sent you a code.",
      );
    } catch {
      setCodeNotice("We couldn't send a code just now. Please try again.");
    } finally {
      setRequestingCode(false);
    }
  }

  if (state === "done") {
    return (
      <div className="flex flex-col gap-4">
        {/* ⛔ TWO SENTENCES, BECAUSE THIS COMPONENT HAS TWO MOUNTS AND ONLY ONE
            OF THEM ENDS HERE. See `onwardStepFollows`: promising to be in touch
            is true on the dashboard and false on the token journey's close,
            where the next step renders directly below this. */}
        <p data-slot="authorised-notice" className="text-sm">
          Thanks. We&apos;ve recorded that you&apos;re happy with this figure.{" "}
          {onwardStepFollows
            ? outcome?.charge === "failed"
              ? "Save a different card below to finish payment."
              : outcome?.charge === "processing"
                ? "Your bank is confirming the payment. Your return will be available once it succeeds."
                : "Carry on below to finish your return."
            : "We'll check it over and be in touch about signing and posting your return."}
        </p>

        {/* THE RECEIPT. Authorising is the moment the fee is taken, so a screen
            that acknowledges only the figure is a payment with no receipt — and
            the decline branch below is the only place a customer whose card
            failed is ever told. Both were previously invisible: the route
            already reported this and the client discarded it. */}
        {(outcome?.charge === "succeeded" ||
          outcome?.charge === "processing") &&
          outcome.feePence !== null && (
            <p data-slot="charge-receipt" className="text-sm">
              {outcome.charge === "processing"
                ? `Your bank is still confirming the ${formatPence(outcome.feePence)} filing fee on your saved card`
                : `We've taken the ${formatPence(outcome.feePence)} filing fee from your saved card`}
              . It shows on your statement as{" "}
              {QUIBO_STATEMENT_DESCRIPTOR_PREFIX}{" "}
              {QUIBO_STATEMENT_DESCRIPTOR_SUFFIX}. The account name is our
              parent company.
            </p>
          )}

        {/* Says plainly that nothing was taken AND that the authorisation is
            safe. The route saves the authorisation before charging and never
            makes it conditional on the card, so "we couldn't take payment" must
            not read as "you need to do this again". */}
        {outcome?.charge === "failed" && (
          <p data-slot="charge-failed" className="text-sm text-destructive">
            We couldn&apos;t take the filing fee from your card, so nothing has
            been charged. Your figure is authorised either way.{" "}
            {onwardStepFollows
              ? "Save a new card below and retry payment."
              : "We'll be in touch about payment."}
          </p>
        )}

        {/* The onward step, and the reason the document pipeline now reaches
            the return at all: this link carries the AUTHORISED figure into the
            SA100, where the calculator route could only carry a self-reported
            one. Rendered only when the paper-post flow is live. */}
        {preparedReturnHref && (
          <Button
            render={<Link href={preparedReturnHref} />}
            data-slot="prepare-return-cta"
            // A filled action, so it must NOT be a link-shaped one: `subtle-link`'s
            // `p-0` would collapse a painted control to the height of its own text.
            // The default size is the stock height every form control now shares.
            className="w-full"
          >
            Prepare my return to print and post
          </Button>
        )}

        {/* Still shown afterwards: the customer has just authorised a number
            and taking it off screen the moment they do is exactly when they
            most want to re-read it. */}
        <FlowSummary
          compact={compact}
          result={result}
          applied={applied}
          flags={flags}
          ledgerRows={ledgerRows}
        />
      </div>
    );
  }

  // Card first. The summary and its authorise button only appear once a mandate
  // exists, so there is no path where authorising charges a card we don't hold.
  if (needsCard && !cardSaved) {
    return (
      <div className="flex flex-col gap-4">
        <FlowSummary
          compact={compact}
          result={result}
          applied={applied}
          flags={flags}
          ledgerRows={ledgerRows}
          ledgerOwnership={ledgerEditable ? ownership : undefined}
          reviewHref={reviewHref}
          onLedgerUnsettledChange={handleLedgerUnsettledChange}
        />
        <CardMandateForm
          ownership={ownership}
          // The claim is the figure the server just recomputed, so the fee band
          // is derived from a number the customer cannot influence.
          claimPence={result.overpaidPence}
          onSaved={(paymentId, amountPence) => {
            // Concurrent setup requests can finish out of order; retain this exact record.
            setSavedPaymentId(paymentId);
            setNewCardFeePence(amountPence);
            onCardSaved?.(amountPence);
            setCardSaved(true);
          }}
        />
      </div>
    );
  }

  if (state === "code") {
    const codeIsValid = /^\d{6}$/.test(code);
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">
          For your security we need a code from your phone before we authorise
          your return and take payment.
        </p>
        {codeFallback ? (
          <p data-slot="code-fallback" className="text-sm" aria-live="polite">
            We do not have a mobile number for you, so we have emailed you a
            sign-in link instead. Open it on this device to continue.
          </p>
        ) : (
          <>
            {codeNotice && (
              <p data-slot="code-notice" className="text-sm" aria-live="polite">
                {codeNotice}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={requestingCode}
              onClick={requestCode}
            >
              {requestingCode ? "Sending code…" : "Send me a code"}
            </Button>
            <label
              className="flex flex-col gap-1 text-sm"
              htmlFor="authorise-code"
            >
              6-digit code
              <input
                id="authorise-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(event) =>
                  setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                }
                className="rounded-md border px-3 py-2"
              />
            </label>
            <Button
              type="button"
              disabled={!codeIsValid}
              onClick={() => authorize(undefined, code)}
            >
              {amountToPayPence !== null
                ? `Confirm code and pay ${formatPence(amountToPayPence)}`
                : "Confirm and authorise"}
            </Button>
          </>
        )}
      </div>
    );
  }

  // A second check fired and the customer has not confirmed it yet. Aaron,
  // 2026-08-18: "If one fires — yes, ask them to double-check and confirm it."
  //
  // THE COPY MUST NOT NARROW WHAT THEY ARE APPROVING. He has made that point twice
  // — most recently "the wording on the screen should also make clear that they are
  // still approving the whole return, not just the items we have highlighted" — so
  // highlighting some figures must not read as approving only those.
  if (state === "flagged") {
    return (
      <div className="flex flex-col gap-4">
        <div
          data-slot="second-check-prompt"
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm"
        >
          <p className="font-medium">
            Please double-check these before you confirm
          </p>
          <ul className="mt-2 flex list-disc flex-col gap-2 pl-5">
            {serverFlags.map((f) => (
              <li key={`${f.code}:${f.merchantKey ?? "case"}`}>{f.message}</li>
            ))}
          </ul>
          <p className="mt-3">
            These are our own review prompts, not HMRC limits. Being over one
            does not mean anything is wrong. You are still approving the{" "}
            <strong>whole return</strong>, not only the points we have
            highlighted here.
          </p>
        </div>
        {unsettledLedgerBatches > 0 ? (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            Saving your changes…
          </p>
        ) : (
          <Button
            // No in-flight guard needed here, unlike the idle button below: clicking
            // moves state to "saving", which unmounts this whole branch.
            onClick={() =>
              authorize(
                serverFlags.map((f) => f.code),
                code || undefined,
              )
            }
            // `cta`, not `block`: a filled action, so `block`'s `p-0` would collapse it
            // to the height of its own text. See the size's comment in button.tsx.
            className="w-full"
          >
            {amountToPayPence !== null
              ? `I've checked these. Pay ${formatPence(amountToPayPence)} and ${payToDownload ? "download my return" : "see my form"}`
              : "I've checked these, authorise my return"}
          </Button>
        )}
        <FlowSummary
          compact={compact}
          result={result}
          applied={applied}
          flags={flags}
          ledgerRows={ledgerRows}
          ledgerOwnership={ledgerEditable ? ownership : undefined}
          reviewHref={reviewHref}
          onLedgerUnsettledChange={handleLedgerUnsettledChange}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {state === "failed" && (
        <p data-slot="authorise-error" className="text-sm text-destructive">
          We couldn&apos;t record that just now. Please try again. Nothing
          you&apos;ve answered has been lost.
        </p>
      )}
      <FlowSummary
        compact={compact}
        result={result}
        applied={applied}
        flags={flags}
        ledgerRows={ledgerRows}
        ledgerOwnership={ledgerEditable ? ownership : undefined}
        reviewHref={reviewHref}
        onLedgerUnsettledChange={handleLedgerUnsettledChange}
        // Straight through: the summary owns the priced action, this owns the POST.
        savedFeePence={amountToPayPence}
        payToDownload={payToDownload}
        // Disabled while in flight by omitting the handler would hide the
        // button entirely (that is the provisional signal), so the guard is
        // inside `authorize` instead: a second click while saving re-POSTs,
        // and the table is append-only, so it would write a duplicate row.
        // WRAPPED, never passed bare. `onAuthorize` is wired straight to a
        // Button's onClick, so React would supply the click EVENT as the first
        // argument — which `authorize` would read as `acknowledgedFlagCodes` and
        // then try to JSON.stringify, throwing on the event's circular structure
        // and reporting a failure the server never saw.
        onAuthorize={state === "saving" ? () => {} : () => authorize()}
      />
    </div>
  );
}
