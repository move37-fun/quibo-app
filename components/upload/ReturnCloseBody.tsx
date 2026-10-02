"use client";

/**
 * The close, as the subbie sees it: preview, declaration, validated tax identity,
 * card and payment, then an automatic clean-return download.
 *
 * The declaration is recorded before the identity form mounts. Its details are
 * validated by the prepared-return preflight before a payment control appears.
 * Clean boxes and PDF output are server-gated on confirmed payment.
 *
 * ⛔ DELIBERATELY THIN. Everything about deciding WHO may authorise, WHAT the
 * figure is, WHETHER a card is needed and HOW FAR this case has already got
 * happens on the server, in the token or dashboard return page, and arrives
 * here as plain data. Both stage facts are read from `return_authorizations` and
 * `return_declarations` on every load, so a reload lands on the same stage; this
 * component's own state only ever moves them forward within one visit.
 *
 * ⛔ `AuthorizationFlow` IS REUSED, NOT REIMPLEMENTED. Its entire coupling to the
 * signed-in dashboard was one prop, and Stage 4 replaced that prop with the
 * shared `CaseOwnership` discriminant. A second component that takes money would
 * be the last place in this product duplication belongs: the branch order (done,
 * needs-card, flagged, default), the second-check acknowledgement, the receipt
 * and the decline notice are all decisions that must not exist twice.
 *
 * ⚠️ THE PREVIEW IS FETCHED, NEVER SRC'D. `/api/upload/return-preview` is a POST,
 * because the token is a credential and a credential must never sit in a URL. So
 * there is no `<iframe src>` to write: the bytes are fetched, wrapped in an
 * object URL and revoked when this component goes away.
 */

import { ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { CardMandateForm } from "@/components/billing/CardMandateForm";
import { AuthorizationFlow } from "@/components/dashboard/AuthorizationFlow";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { PrepareReturnForm } from "@/components/file-help/PrepareReturnForm";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ReturnCalculationExplanation } from "@/components/upload/ReturnCalculationExplanation";
import type { TaxRegion } from "@/config/tax-rates";
import type { PreparePane } from "@/lib/calculator/steps";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import { formatPence } from "@/lib/expense-form/copy";
import type { FormCalculationRow } from "@/lib/filing/form-calculation-explanation";
import type { FilingFigures } from "@/lib/filing/sa103s-return";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type { RecomputeResult } from "@/lib/recompute/types";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

/**
 * What the preview fetch has got to.
 *
 * TWO failure kinds, not one, because they need different sentences. `refused`
 * is the route's own 409: the figures are readable but this return cannot be
 * produced (turnover above the short form's ceiling, a net loss, a tax year we
 * hold no template for). Reloading will never change that, so the honest offer
 * is an actionable refusal before payment. `failed` is anything else, which a
 * retry can genuinely fix.
 */
type PreviewState =
  | { kind: "loading" }
  | { kind: "ready"; url: string }
  | { kind: "refused"; reason: string }
  | { kind: "failed" };

function ReturnOffer({
  ownership,
  paymentRequired,
  feePence,
  paymentState,
  authorized,
  declared,
  onDeclared,
}: {
  ownership: CaseOwnership;
  paymentRequired: boolean;
  feePence: number | null;
  paymentState:
    | "ready"
    | "card_required"
    | "payment_failed"
    | "payment_pending";
  authorized: boolean;
  declared: boolean;
  onDeclared: () => void;
}) {
  const paid = paymentState === "ready";
  const paymentInProgress = authorized && !paid;
  const action = paid
    ? "View and download your return"
    : paymentInProgress
      ? paymentState === "payment_pending"
        ? "Check payment status"
        : "Finish payment"
      : "Continue to filing details";

  return (
    <Card
      data-slot="return-offer"
      className="rounded-3xl border border-border bg-card p-6 ring-0 sm:p-8"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant={paid ? "success" : "warning"}>
          {paid
            ? paymentRequired
              ? "Payment complete"
              : "Return ready"
            : "2025/26 return"}
        </Badge>
        {paymentRequired && !paid && (
          <span className="text-sm font-semibold tabular-nums text-foreground">
            {feePence === null
              ? "One-off fee shown before payment"
              : `${formatPence(feePence)} one-off fee`}
          </span>
        )}
      </div>
      <h2 className="font-heading max-w-2xl text-2xl font-semibold leading-tight text-foreground sm:text-3xl">
        {!declared
          ? "Your return is prepared"
          : paid
            ? "Your completed return is ready"
            : paymentInProgress
              ? "One last step to get your return"
              : "Continue to your filing details"}
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {paid
          ? "Your completed PDF is available below. Check it, then file it with HMRC yourself."
          : paymentInProgress
            ? paymentState === "payment_pending"
              ? "Your bank is confirming payment. Your completed PDF will be available once it succeeds."
              : "Your details are saved. Finish payment to unlock the completed PDF."
            : paymentRequired
              ? "Confirm your declaration and filing details. Your completed PDF downloads automatically after payment; you then file it with HMRC yourself."
              : "Your completed PDF is free and downloads automatically when you finish; you then file it with HMRC yourself."}
      </p>
      {!paid && (
        <Button variant="outline" render={<a href="#return-preview" />}>
          Review preview PDF
        </Button>
      )}
      {!declared ? (
        <div className="border-t border-border pt-4">
          <DeclarationGate
            heading="Confirm your declaration"
            intro="Confirm all four statements to continue."
            ctaLabel="Continue to filing details"
            ownership={ownership}
            source={
              ownership.kind === "token" ? "upload_token_return" : "dashboard"
            }
            onConfirmed={onDeclared}
            framed={false}
          />
        </div>
      ) : (
        <Button size="lg" render={<a href="#complete-return" />}>
          {action}
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Button>
      )}
    </Card>
  );
}

/**
 * Fetch the stamped preview and hand back an object URL for it.
 *
 * ⚠️ REVOKED ON UNMOUNT. An object URL pins the whole PDF in memory for the life
 * of the document, and this page is one a subbie moves back and forth on.
 */
function useReturnPreview(ownership: CaseOwnership): PreviewState {
  const [state, setState] = useState<PreviewState>({ kind: "loading" });
  const ownershipKind = ownership.kind;
  const ownershipKey =
    ownership.kind === "token" ? ownership.token : ownership.leadId;

  useEffect(() => {
    let canceled = false;
    let created: string | null = null;

    (async () => {
      try {
        const res = await fetch("/api/upload/return-preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // The shared ownership discriminant, exactly as every other
          // token-capable route takes it. No lead id: there is nothing here for
          // a caller to assert.
          body: JSON.stringify({
            ownership:
              ownershipKind === "token"
                ? { kind: "token", token: ownershipKey }
                : { kind: "session", leadId: ownershipKey },
          }),
        });
        if (!res.ok) {
          if (!canceled) {
            const refusal = (await res.json().catch(() => null)) as {
              error?: string;
            } | null;
            setState(
              res.status === 409
                ? {
                    kind: "refused",
                    reason: refusal?.error ?? "return_unavailable",
                  }
                : { kind: "failed" },
            );
          }
          return;
        }
        const blob = await res.blob();
        if (canceled) return;
        created = URL.createObjectURL(blob);
        setState({ kind: "ready", url: created });
      } catch {
        if (!canceled) setState({ kind: "failed" });
      }
    })();

    return () => {
      canceled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [ownershipKey, ownershipKind]);

  return state;
}

/**
 * The preview panel.
 *
 * Four states, and the copy has to be true in all of them. Neither failure
 * branch claims the figures are wrong, because they are not: the document could
 * not be produced, the case is fine.
 */
function ReturnPreview({
  preview,
  reviewHref,
}: {
  preview: PreviewState;
  reviewHref: string;
}) {
  return (
    <Card
      id="return-preview"
      className="scroll-mt-6 rounded-3xl p-5 sm:p-6"
      data-slot="return-preview"
    >
      <h2 className="text-2xl font-bold">Check your preview</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Every page is stamped while this is a preview. Nothing has been signed
        and nothing has been posted.
      </p>
      {preview.kind === "ready" && (
        <a
          href="#calculation-explanation"
          className="mt-3 inline-block text-sm font-medium underline underline-offset-4"
        >
          See how your answers became the figures in this PDF
        </a>
      )}

      {preview.kind === "loading" && (
        <p
          data-slot="preview-loading"
          className="text-muted-foreground mt-4 text-sm"
        >
          Getting your return ready to look at…
        </p>
      )}

      {preview.kind === "failed" && (
        <p data-slot="preview-failed" className="text-destructive mt-4 text-sm">
          We couldn&apos;t produce your return just now. Nothing you&apos;ve
          answered has been lost. Please reload this page to try again.
        </p>
      )}

      {preview.kind === "refused" && (
        <div data-slot="preview-refused" className="mt-4 text-sm">
          <p>
            {preview.reason === "questions_outstanding" ||
            preview.reason === "turnover_declared"
              ? "Some questions still need answers before we can prepare your return."
              : preview.reason === "return_incomplete"
                ? "A claim detail is still unresolved. Review your answers before continuing."
                : preview.reason === "unsupported_form_year" ||
                    preview.reason === "unsupported_tax_year"
                  ? "We can prepare this return only for the 2025/26 tax year."
                  : preview.reason === "turnover_above_short_form_limit"
                    ? "Your turnover needs the full self-employment form, which this service cannot prepare."
                    : preview.reason === "net_loss"
                      ? "This return includes a loss, which this service cannot prepare."
                      : "We cannot prepare this case with the supported 2025/26 rules."}{" "}
            You will not be charged.
          </p>
          {(preview.reason === "questions_outstanding" ||
            preview.reason === "turnover_declared" ||
            preview.reason === "return_incomplete") && (
            <a href={reviewHref} className="mt-2 inline-block underline">
              Review your answers
            </a>
          )}
        </div>
      )}

      {preview.kind === "ready" && (
        <>
          {/*
            `<object>` rather than `<iframe>`: a browser with no built-in PDF
            viewer renders the fallback inside it instead of an empty white box,
            and the fallback is a real control rather than an apology.
          */}
          <object
            data={preview.url}
            type="application/pdf"
            aria-label="Your prepared tax return"
            className="mt-4 h-[70vh] w-full rounded-2xl border"
          >
            <p className="text-sm">
              Your browser can&apos;t show PDFs on the page.{" "}
              <a
                href={preview.url}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Open your return in a new tab
              </a>
              .
            </p>
          </object>
          <p className="mt-3 text-sm">
            <a
              data-slot="preview-new-tab"
              href={preview.url}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Open your return in a new tab
            </a>
          </p>
        </>
      )}
    </Card>
  );
}

/**
 * The close.
 *
 * Every decision below arrives as plain data, decided server-side.
 * ⛔ NO FUNCTION CROSSES THE SERVER/CLIENT BOUNDARY into this component, not
 * even a no-op arrow: that throws as the masked React error #441, which neither
 * `tsc` nor the jsdom suite can see.
 */
export function ReturnCloseBody({
  token,
  ownership,
  reviewHref,
  result,
  applied,
  flags,
  needsCard,
  feePence,
  alreadyAuthorized,
  declarationRecorded,
  figures,
  taxYear,
  region,
  businessDescription,
  initialFullName,
  ledgerRows = [],
  calculationRows,
  initialPaymentState = "card_required",
}: {
  token?: string;
  ownership?: CaseOwnership;
  reviewHref?: string;
  result: RecomputeResult;
  applied: AppliedAnswers;
  flags: readonly SecondCheckFlag[];
  /** Billing eligible and no mandate yet. Decided server-side. */
  needsCard: boolean;
  /**
   * The fee already resolved onto this person's saved mandate, in pence, or
   * null when there is none to name.
   *
   * ⚠️ THE STORED AMOUNT, NEVER A RE-DERIVED ONE. It is read off the payment row
   * the charge will actually bill, through `feeToShowPence`, so the figure named
   * here cannot differ from the figure taken.
   */
  feePence: number | null;
  alreadyAuthorized: boolean;
  /**
   * Whether `return_declarations` already holds one for this case.
   *
   * ⛔ SERVER-DERIVED, LIKE `alreadyAuthorized` AND FOR THE SAME REASON. The
   * stage of this page has to survive a reload: held in client memory alone, a
   * subbie who declared and came back on their link would be asked to declare
   * again, and one who closed the tab mid-form would find the gate gone.
   */
  declarationRecorded: boolean;
  /**
   * The authorised figures, for DISPLAY on the identity form.
   *
   * `/api/prepared-return` re-reads all of them from the `return_authorizations`
   * snapshot server-side on the token branch and ignores whatever the form
   * posts, so these can never change what is printed.
   */
  figures: FilingFigures;
  taxYear: string;
  /**
   * The region the figure was computed under. Supplied, so `PrepareReturnForm`
   * does not re-ask it: a subbie must not be able to contradict the band table
   * their authorised figure was built on.
   */
  region: TaxRegion;
  businessDescription: string;
  /** The calculator name saved on this lead, for the editable SA100 name field. */
  initialFullName: string | null;
  ledgerRows?: readonly LedgerRow[];
  /** Server-built explanation of the exact figure sent to PDF preparation. */
  calculationRows: readonly FormCalculationRow[];
  initialPaymentState?:
    | "ready"
    | "card_required"
    | "payment_failed"
    | "payment_pending";
}) {
  const caseOwnership: CaseOwnership = ownership ?? {
    kind: "token",
    token: token ?? "",
  };
  const questionsHref =
    reviewHref ??
    (token ? `/upload/${encodeURIComponent(token)}/questions` : "/dashboard");
  const preview = useReturnPreview(caseOwnership);
  /**
   * The two facts that decide the stage, each seeded from the server and only
   * ever moved forward by this session's own success.
   *
   * ⛔ `justDeclared` IS THE ONLY THING THAT MOUNTS THE IDENTITY FORM, alongside
   * the server's own count. `PrepareReturnForm` hard-codes all four declaration
   * confirmations to `true` on the strength of being reachable only through
   * `DeclarationGate`, and `/api/prepared-return` cannot catch a breach because
   * it re-validates the declaration's version and completeness — which a
   * hard-coded `true` satisfies perfectly. So mounting the form before a row
   * exists does not fail: it produces a signed-looking return whose declaration
   * nobody made. Same invariant `PreparedReturnFlow` records for the dashboard.
   */
  const [justAuthorized, setJustAuthorized] = useState(false);
  const [justDeclared, setJustDeclared] = useState(false);
  // Panes are local state here, exactly as they are in `PreparedReturnFlow`:
  // this page is a station reached by its own URL, not a step in a client-side
  // wizard, so there is no step token for a pane to hang off.
  const [pane, setPane] = useState<PreparePane | null>(null);
  const [filingDetails, setFilingDetails] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [paymentState, setPaymentState] = useState(initialPaymentState);
  const [newMandateFeePence, setNewMandateFeePence] = useState<number | null>(
    null,
  );
  const [retryFeePence, setRetryFeePence] = useState<number | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  const authorized = alreadyAuthorized || justAuthorized;
  const declared = declarationRecorded || justDeclared;
  const paid = paymentState === "ready";
  const paymentRequired = needsCard || feePence !== null;
  const amountToPayPence = retryFeePence ?? feePence ?? newMandateFeePence;

  useEffect(() => {
    if (!filingDetails || authorized) return;
    const paymentStep = document.getElementById("payment-step");
    paymentStep?.focus({ preventScroll: true });
    paymentStep?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [filingDetails, authorized]);

  async function retryPayment() {
    setRetrying(true);
    setRetryError(null);
    try {
      const response = await fetch("/api/billing/retry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          caseOwnership.kind === "token"
            ? { token: caseOwnership.token }
            : { ownership: caseOwnership },
        ),
      });
      const body = (await response.json()) as {
        charge?: string;
        error?: string;
      };
      if (!response.ok) {
        setPaymentState("payment_failed");
        setRetryFeePence(null);
        setRetryError(
          body.error === "pdf_unavailable"
            ? "Your prepared PDF is no longer available. Confirm your filing details again above, then save a card to retry payment."
            : "We couldn't complete the payment retry. Please refresh this page and try again.",
        );
        return;
      }
      setPaymentState(
        response.ok && body.charge === "succeeded"
          ? "ready"
          : body.charge === "failed"
            ? "payment_failed"
            : "payment_pending",
      );
      if (body.charge === "failed") {
        setRetryFeePence(null);
        setRetryError("We couldn't charge that card. Please try another card.");
      }
    } catch {
      setPaymentState("payment_failed");
      setRetryFeePence(null);
      setRetryError("Network error. Please try again.");
    } finally {
      setRetrying(false);
    }
  }

  /**
   * ⛔ NOTHING THAT TAKES MONEY RENDERS UNTIL THE RETURN IS ON SCREEN.
   *
   * This page's server-side gate refuses wherever `POST /api/dashboard/authorize`
   * refuses, but the PREVIEW route refuses in three further places the figure
   * itself cannot show: turnover at or above the short form's ceiling, a net
   * loss, and a tax year we hold no template for. A subbie can therefore pass
   * every gate the page checks and still be someone whose return we cannot
   * produce — and offering them a card there would take a fee for a document
   * `/api/prepared-return` then refuses, which is the precise failure the
   * preview exists to prevent.
   *
   * An ALREADY-AUTHORISED case is the exception, and it must be: they have paid,
   * and hiding the acknowledgement of a payment because a document failed to
   * render would be the worse error by a distance.
   */
  const canClose = preview.kind === "ready" || alreadyAuthorized;

  return (
    <div className="flex flex-col gap-6">
      {canClose && (
        <ReturnOffer
          ownership={caseOwnership}
          paymentRequired={paymentRequired}
          feePence={amountToPayPence}
          paymentState={paymentState}
          authorized={authorized}
          declared={declared}
          onDeclared={() => {
            setJustDeclared(true);
            document.getElementById("complete-return")?.scrollIntoView?.({
              behavior: "smooth",
            });
          }}
        />
      )}
      <ReturnPreview preview={preview} reviewHref={questionsHref} />
      {preview.kind === "ready" && (
        <ReturnCalculationExplanation rows={calculationRows} />
      )}

      {canClose && (
        <section
          id="complete-return"
          className="scroll-mt-6 space-y-6"
          aria-label="Complete your return"
        >
          {declared && (
            <PrepareReturnForm
              figures={figures}
              ownership={caseOwnership}
              taxYear={taxYear}
              region={region}
              businessDescription={businessDescription}
              initialFullName={initialFullName}
              pane={pane}
              onPane={setPane}
              preflightOnly={!paid}
              onPreflight={setFilingDetails}
              autoDownloadWhenReady
              onBack={() => window.location.assign(questionsHref)}
            />
          )}

          {declared && filingDetails && !authorized && (
            <section
              id="payment-step"
              className="scroll-mt-6"
              tabIndex={-1}
              aria-label="Payment"
            >
              <AuthorizationFlow
                // The token is the whole proof. The route resolves the lead from it
                // server-side, so nothing here names a case.
                ownership={caseOwnership}
                result={result}
                applied={applied}
                flags={flags}
                ledgerRows={ledgerRows}
                ledgerEditable={false}
                payToDownload
                reviewHref={`${questionsHref}#expense-review`}
                needsCard={needsCard}
                alreadyAuthorized={alreadyAuthorized}
                // THE PRICE AT THE MOMENT OF THE CLICK, on the button itself.
                //
                // The final button names the stored amount and the automatic PDF
                // handover. The setup-intent response also updates this amount in
                // the current visit, before the server has rendered a fresh page.
                savedFeePence={amountToPayPence}
                onCardSaved={setNewMandateFeePence}
                // ⛔ TRUE BECAUSE THE DECLARATION AND THE IDENTITY FORM RENDER BELOW,
                // and it is what makes the done sentence honest here. The dashboard
                // hands the case back to us and says so; this page hands the return
                // over on the spot, so "we'll be in touch" would be a promise of the
                // wrong thing to somebody who has just paid to see their form.
                onwardStepFollows
                // ⛔ STILL NULL, and not an oversight. `preparedReturnHref` is a LINK
                // to a separate page, and there is no separate page here: the onward
                // step renders below, on this one. A href pointing anywhere would
                // either leave the journey or reload the screen they are already on.
                preparedReturnHref={null}
                // Reveals the declaration below without a round trip. The same fact
                // is read from `return_authorizations` on every load, so a reload
                // lands in the same place rather than back at the button.
                onAuthorized={() => setJustAuthorized(true)}
                filingDetails={filingDetails}
                onCharge={(charge) =>
                  setPaymentState(
                    charge === "succeeded" || charge === "none"
                      ? "ready"
                      : charge === "failed"
                        ? "payment_failed"
                        : "payment_pending",
                  )
                }
              />
            </section>
          )}

          {/* A failed charge leaves the authorization intact. A replacement card
              can be saved and charged without creating a second authorization. */}
          {authorized && !paid && (
            <Card className="rounded-3xl p-5" data-slot="payment-recovery">
              <h2 className="text-xl font-bold">
                Finish payment to get your return
              </h2>
              {paymentState === "payment_failed" ? (
                retryFeePence === null ? (
                  <CardMandateForm
                    ownership={caseOwnership}
                    claimPence={result.overpaidPence}
                    onSaved={(_paymentId, amountPence) => {
                      setRetryError(null);
                      setRetryFeePence(amountPence);
                    }}
                  />
                ) : (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      Your replacement card is ready. Confirm the one-off fee
                      below to unlock your completed PDF.
                    </p>
                    <Button
                      type="button"
                      className="w-full"
                      disabled={retrying}
                      onClick={() => void retryPayment()}
                    >
                      Pay {formatPence(retryFeePence)} and download my return
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setRetryFeePence(null)}
                    >
                      Use a different card
                    </Button>
                  </div>
                )
              ) : (
                <p className="mt-2 text-sm">
                  Your bank is confirming the payment. Your return will be
                  available once it succeeds.
                </p>
              )}
              {retrying && <p className="text-sm">Checking payment…</p>}
              {retryError && (
                <Alert variant="destructive" className="mt-3">
                  <AlertTitle>Payment was not taken</AlertTitle>
                  <AlertDescription>{retryError}</AlertDescription>
                </Alert>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => window.location.reload()}
              >
                Refresh payment status
              </Button>
            </Card>
          )}
        </section>
      )}
    </div>
  );
}
