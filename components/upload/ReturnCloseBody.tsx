"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CardMandateForm } from "@/components/billing/CardMandateForm";
import { SupportDialog } from "@/components/contact/SupportDialog";
import { AuthorizationFlow } from "@/components/dashboard/AuthorizationFlow";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AdditionalPagesQuestion } from "@/components/upload/AdditionalPagesQuestion";
import { PaidFilingGuide } from "@/components/upload/PaidFilingGuide";
import { ReturnCalculationExplanation } from "@/components/upload/ReturnCalculationExplanation";
import { ReturnOfferDetails } from "@/components/upload/ReturnOfferDetails";
import type { TaxRegion } from "@/config/tax-rates";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { FormCalculationRow } from "@/lib/filing/form-calculation-explanation";
import type { FilingFigures } from "@/lib/filing/sa103s-return";
import { rememberPaidCase } from "@/lib/journey/paid-navigation";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type { RecomputeResult } from "@/lib/recompute/types";
import { useReturnScopeAnswer } from "@/lib/return-scope/use-return-scope-answer";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

type PaymentState =
  | "ready"
  | "card_required"
  | "payment_failed"
  | "payment_pending";

/** Shared final Form: declarations, payment controls and a paid filing guide. */
export function ReturnCloseBody({
  token,
  revisionId,
  filed = false,
  ownership,
  reviewHref,
  result,
  refundPence,
  applied,
  flags = [],
  needsCard,
  alreadyAuthorized,
  calculationRows,
  ledgerRows = [],
  initialPaymentState = "card_required",
  billingAvailable = true,
  upfrontFeePence = null,
}: {
  token?: string;
  revisionId?: string;
  filed?: boolean;
  ownership?: CaseOwnership;
  reviewHref?: string;
  result?: RecomputeResult;
  refundPence?: number;
  applied?: AppliedAnswers;
  flags?: readonly SecondCheckFlag[];
  needsCard: boolean;
  feePence: number | null;
  alreadyAuthorized: boolean;
  calculationRows: readonly FormCalculationRow[];
  ledgerRows?: readonly LedgerRow[];
  initialPaymentState?: PaymentState;
  billingAvailable?: boolean;
  upfrontFeePence?: number | null;
  // Wire compatibility for older page callers; these never enter a PDF request.
  declarationRecorded?: boolean;
  figures?: FilingFigures;
  taxYear?: string;
  region?: TaxRegion;
  businessDescription?: string;
  initialFullName?: string | null;
}) {
  const proof = useMemo<CaseOwnership>(
    () => ownership ?? { kind: "token", token: token ?? "" },
    [ownership, token],
  );
  const questionsHref =
    reviewHref ??
    (token ? `/upload/${encodeURIComponent(token)}/questions` : "/dashboard");
  const [authorized, setAuthorized] = useState(alreadyAuthorized);
  // Require an explicit declaration this visit before mounting any payment UI,
  // including replacement cards. Historical evidence never preselects the boxes.
  const [declared, setDeclared] = useState(false);
  const [paymentState, setPaymentState] = useState(initialPaymentState);
  const [cardAttempt, setCardAttempt] = useState(0);
  const [replacementPaymentId, setReplacementPaymentId] = useState<
    string | null
  >(null);
  const [retrying, setRetrying] = useState(false);
  const retryInFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [guideLoaded, setGuideLoaded] = useState(false);
  const paid = paymentState === "ready";
  const scopeAnswer = useReturnScopeAnswer(proof, paid);
  const additionalPages = scopeAnswer.value;
  useEffect(() => {
    // Protection lasts for this browser document, even after navigating away from
    // Form. A reload discards client caches and uses the server ownership guards.
    if (paid) rememberPaidCase(proof);
  }, [paid, proof]);
  const calculatedRefundPence = refundPence ?? result?.overpaidPence ?? 0;

  async function retryPayment(paymentId = replacementPaymentId) {
    if (retryInFlight.current) return;
    retryInFlight.current = true;
    setRetrying(true);
    setError(null);
    try {
      const response = await fetch("/api/billing/retry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownership: proof,
          ...(paymentId ? { paymentId } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        charge?: string;
        error?: string;
      } | null;
      if (!response.ok && body?.error === "payment_pending") {
        window.location.reload();
        return;
      }
      if (!response.ok) {
        setError(
          body?.error === "pdf_unavailable"
            ? "We couldn't prepare your filing guide. No payment was taken. Please try again."
            : "Payment was not taken. Please refresh the page and try again.",
        );
        return;
      }
      if (body?.charge === "succeeded") {
        setPaymentState("ready");
      } else {
        setPaymentState(
          body?.charge === "failed" ? "payment_failed" : "payment_pending",
        );
        // A declined card needs a fresh setup, so replacement details are confirmed again.
        if (body?.charge === "failed") setCardAttempt((attempt) => attempt + 1);
      }
    } catch {
      setError("Payment was not taken. Please try again.");
    } finally {
      retryInFlight.current = false;
      setRetrying(false);
    }
  }

  return (
    <div className="flex flex-col gap-6" data-slot="return-close-body">
      <Card
        data-slot="return-offer"
        className="rounded-3xl border border-border bg-card p-6 ring-0 sm:p-8"
      >
        <Badge variant={paid ? "success" : "warning"}>
          {paid ? "Payment complete" : "Your 2025/26 return"}
        </Badge>
        <ReturnOfferDetails
          refundPence={calculatedRefundPence}
          paid={paid}
          upfrontFeePence={upfrontFeePence}
        />
        {!paid && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            {filed
              ? "Use the revised figures to correct your existing return. Follow HMRC’s amendment guidance for how you originally filed. Updating Quibo does not amend your return with HMRC."
              : "Your filing guide shows the figures beside the matching HMRC steps. Enter them on HMRC’s website and complete your personal details there. Paying Quibo does not submit your return."}
          </p>
        )}
        {!paid && (
          <a
            href={questionsHref}
            className="w-fit text-sm font-medium underline underline-offset-4"
          >
            Review your answers
          </a>
        )}
        {paid ? (
          <div
            className="border-t border-border pt-6"
            data-slot="paid-filing-guide"
          >
            <AdditionalPagesQuestion
              value={additionalPages}
              onChange={scopeAnswer.change}
              ownership={proof}
              disabled={scopeAnswer.disabled}
              loading={scopeAnswer.loading}
              saving={scopeAnswer.saving}
              error={scopeAnswer.error}
              onRetry={scopeAnswer.retry}
            />
            {scopeAnswer.keepTableMounted ? (
              <div
                className={!scopeAnswer.canOpenTable ? "invisible" : undefined}
                inert={!scopeAnswer.canOpenTable}
              >
                <PaidFilingGuide
                  key={JSON.stringify([proof, revisionId ?? "original"])}
                  ownership={proof}
                  revisionId={revisionId}
                  filed={filed}
                  onLoaded={setGuideLoaded}
                />
              </div>
            ) : additionalPages === null ? (
              <p className="text-sm text-muted-foreground">
                Answer the question above to open your filing guide.
              </p>
            ) : null}
          </div>
        ) : !billingAvailable ? (
          <p role="status" className="text-sm text-muted-foreground">
            Payments are currently unavailable. Please come back shortly to pay
            and open your filing guide.
          </p>
        ) : authorized && paymentState === "payment_pending" && !needsCard ? (
          <p role="status" className="text-sm text-muted-foreground">
            Your bank is confirming payment. Your filing guide will be available
            once it succeeds.
          </p>
        ) : !declared ? (
          <DeclarationGate
            ownership={proof}
            heading="Confirm your declaration"
            intro={
              upfrontFeePence
                ? "Check your figures, then confirm all four statements to open the filing guide you have paid for."
                : "Check your figures, then confirm all four statements before continuing to secure payment."
            }
            ctaLabel={
              upfrontFeePence
                ? "Confirm and continue"
                : "Confirm and continue to payment"
            }
            source="return-form"
            framed={false}
            onConfirmed={() => setDeclared(true)}
          />
        ) : !authorized && result && applied ? (
          <AuthorizationFlow
            ownership={proof}
            result={result}
            applied={applied}
            flags={flags}
            needsCard={needsCard}
            savedFeePence={upfrontFeePence ? null : 9900}
            alreadyPaid={!!upfrontFeePence}
            alreadyAuthorized={false}
            ledgerRows={ledgerRows}
            ledgerEditable={false}
            compact
            payToDownload
            reviewHref={questionsHref}
            onwardStepFollows
            preparedReturnHref={null}
            onAuthorized={() => setAuthorized(true)}
            onCharge={(charge) => {
              setPaymentState(
                charge === "succeeded"
                  ? "ready"
                  : charge === "failed"
                    ? "payment_failed"
                    : "payment_pending",
              );
            }}
          />
        ) : (
          <div className="space-y-4" data-slot="payment-recovery">
            {paymentState === "payment_failed" && (
              <Alert variant="destructive">
                <AlertTitle>Payment was not taken</AlertTitle>
                <AlertDescription>
                  Enter a replacement card, then pay £99 to open your filing
                  table.
                </AlertDescription>
              </Alert>
            )}
            {paymentState === "payment_pending" && !needsCard ? (
              <p role="status" className="text-sm text-muted-foreground">
                Your bank is confirming payment. Your filing guide will be
                available once it succeeds.
              </p>
            ) : (
              <CardMandateForm
                key={cardAttempt}
                ownership={proof}
                claimPence={calculatedRefundPence}
                onPay={async (paymentId, amountPence) => {
                  setReplacementPaymentId(paymentId);
                  if (amountPence !== 9900) {
                    setError("Please refresh to confirm the £99 fee.");
                    return;
                  }
                  setError(null);
                  // Charge the exact card just confirmed without another payment click.
                  await retryPayment(paymentId);
                }}
              />
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button
              variant="outline"
              disabled={retrying}
              onClick={() => {
                if (paymentState === "payment_pending") void retryPayment();
                else window.location.reload();
              }}
            >
              Refresh payment status
            </Button>
          </div>
        )}
        {paid && additionalPages !== "yes" && !scopeAnswer.canOpenTable && (
          <SupportDialog
            ownership={proof}
            entryPoint="paid-return"
            label="Need a correction? Contact support"
          />
        )}
      </Card>
      <ReturnCalculationExplanation rows={calculationRows} />
      {paid && scopeAnswer.canOpenTable && guideLoaded && (
        <Card className="rounded-3xl border border-border bg-card p-6 ring-0 sm:p-8">
          <h2 className="text-xl font-semibold">Thank you for using Quibo</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            After you submit your {filed ? "amendment" : "return"}, HMRC will
            decide whether a refund is due. If approved, you should usually
            receive it within 1 to 2 weeks, but it may take 4 weeks or longer.
          </p>
          <SupportDialog
            entryPoint="filing-guide"
            label="Any issues? Contact support"
            buttonVariant="outline"
            ownership={proof}
          />
        </Card>
      )}
    </div>
  );
}
