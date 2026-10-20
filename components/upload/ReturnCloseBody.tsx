"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CardMandateForm } from "@/components/billing/CardMandateForm";
import { SupportDialog } from "@/components/contact/SupportDialog";
import { AuthorizationFlow } from "@/components/dashboard/AuthorizationFlow";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AdditionalPagesQuestion } from "@/components/upload/AdditionalPagesQuestion";
import { ReturnCalculationExplanation } from "@/components/upload/ReturnCalculationExplanation";
import { ReturnOfferDetails } from "@/components/upload/ReturnOfferDetails";
import {
  SA_ONLINE_FILING_DEADLINE,
  SA_PAPER_FILING_DEADLINE,
} from "@/config/hmrc-boxes";
import { HMRC_ONLINE_FILING_URL } from "@/config/online-filing";
import type { TaxRegion } from "@/config/tax-rates";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { FormCalculationRow } from "@/lib/filing/form-calculation-explanation";
import type { FilingFigures } from "@/lib/filing/sa103s-return";
import { rememberPaidCase } from "@/lib/journey/paid-navigation";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type { RecomputeResult } from "@/lib/recompute/types";
import { AMENDMENT_GUIDANCE_URL } from "@/lib/return-revisions/filing-guidance";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

type PaymentState =
  | "ready"
  | "card_required"
  | "payment_failed"
  | "payment_pending";

/** Shared final Form: declarations, payment controls and a paid download. */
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
  const [downloading, setDownloading] = useState(false);
  const downloadInFlight = useRef(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [additionalPages, setAdditionalPages] = useState<"yes" | "no" | null>(
    null,
  );
  const paid = paymentState === "ready";
  useEffect(() => {
    // Protection lasts for this browser document, even after navigating away from
    // Form. A reload discards client caches and uses the server ownership guards.
    if (paid) rememberPaidCase(proof);
  }, [paid, proof]);
  const calculatedRefundPence = refundPence ?? result?.overpaidPence ?? 0;

  const download = useCallback(async () => {
    // Payment alone never starts a download. Require the post-payment scope answer.
    if (!paid || additionalPages !== "no" || downloadInFlight.current) return;
    downloadInFlight.current = true;
    setDownloading(true);
    setDownloadError(null);
    let url: string | null = null;
    try {
      // Bytes are requested only after a successful payment; the API independently
      // checks ownership, entitlement and the immutable artifact binding.
      const response = await fetch("/api/prepared-return?format=pdf", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownership: proof,
          ...(revisionId ? { revisionId } : {}),
        }),
      });
      if (!response.ok) throw new Error("download_unavailable");
      const blob = await response.blob();
      url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "prepared-tax-return.pdf";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setDownloaded(true);
    } catch {
      setDownloadError(
        "Your payment is saved. We couldn't download your PDF just now. Please try again.",
      );
    } finally {
      if (url) URL.revokeObjectURL(url);
      downloadInFlight.current = false;
      setDownloading(false);
    }
  }, [proof, revisionId, paid, additionalPages]);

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
            ? "We couldn't prepare your PDF. No payment was taken. Please try again."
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
        <ReturnOfferDetails refundPence={calculatedRefundPence} paid={paid} />
        <p className="text-sm leading-relaxed text-muted-foreground">
          {additionalPages === "yes"
            ? "Please wait for our reply before submitting your return to HMRC. Paying Quibo does not submit your return."
            : filed
              ? "Use the revised figures to correct your existing return. Follow HMRC’s amendment guidance for how you originally filed. Updating Quibo does not amend your return with HMRC."
              : "Your PDF contains the figures and instructions you need to file online. Transfer the figures into the matching fields on HMRC’s website and complete your personal details there. Paying Quibo does not submit your return."}
        </p>
        {additionalPages !== "yes" && (
          <div
            data-slot="online-filing-guidance"
            className="space-y-4 rounded-2xl border border-primary/30 bg-primary/5 p-5"
          >
            <h3 className="text-lg font-semibold">
              {filed ? "Update your filed return" : "File your return online"}
            </h3>
            {filed ? (
              <p className="text-sm leading-relaxed">
                You have already filed this return. Follow HMRC’s amendment
                guidance and check the time limits for your return.
              </p>
            ) : (
              <p className="text-sm leading-relaxed">
                For 2025/26, the standard online deadline is{" "}
                {SA_ONLINE_FILING_DEADLINE} at 11:59pm. The paper deadline is{" "}
                {SA_PAPER_FILING_DEADLINE}. Posting after that date may lead to
                a late-filing penalty.
              </p>
            )}
            <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed">
              <li>Download your PDF and keep it open as a reference.</li>
              <li>
                {filed
                  ? "Read HMRC’s amendment guidance for how you originally filed, online, on paper or through software."
                  : "Sign in to HMRC and choose your 2025/26 Self Assessment return."}
              </li>
              <li>
                {filed
                  ? "Check the revised figures against your original return and your records."
                  : "Copy each figure into the matching field. The PDF guide shows where to find it."}
              </li>
              <li>
                {filed
                  ? "Submit your amendment using the method HMRC requires. Keep confirmation or proof of posting."
                  : "Complete the remaining questions, check your return and submit it to HMRC. Save the confirmation."}
              </li>
            </ol>
            <Button
              render={
                <a
                  href={filed ? AMENDMENT_GUIDANCE_URL : HMRC_ONLINE_FILING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              {filed ? "Amend your return with HMRC" : "File online with HMRC"}
              <span className="sr-only"> (opens in a new tab)</span>
            </Button>
            <p className="text-sm text-muted-foreground">
              {filed
                ? "Check HMRC’s amendment time limits. If you originally filed on paper, follow its instructions for corrected pages."
                : "Use the PDF as a guide. You do not need to print, sign, post or upload it to HMRC."}
            </p>
          </div>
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
          <div className="space-y-3">
            <AdditionalPagesQuestion
              value={additionalPages}
              onChange={setAdditionalPages}
              ownership={proof}
              disabled={downloading}
            />
            {additionalPages !== "yes" && (
              <>
                <Button
                  className="w-full sm:w-auto"
                  disabled={downloading || additionalPages !== "no"}
                  onClick={() => void download()}
                >
                  {downloading ? "Downloading…" : "Download my PDF"}
                </Button>
                {additionalPages === null && (
                  <p className="text-sm text-muted-foreground">
                    Answer the question above to continue to your PDF.
                  </p>
                )}
                <p className="text-sm text-muted-foreground">
                  If you need to change your generated form after payment,
                  contact support.
                </p>
                <SupportDialog
                  entryPoint="paid-return"
                  label="Contact support"
                />
                {downloaded && (
                  <p role="status" className="text-sm text-muted-foreground">
                    {filed
                      ? "Your PDF download has started. Follow HMRC’s amendment process for how you originally filed."
                      : "Your PDF download has started. Use its guide to complete and submit your return on HMRC’s website."}
                  </p>
                )}
                {downloadError && (
                  <p role="alert" className="text-sm text-destructive">
                    {downloadError}
                  </p>
                )}
              </>
            )}
          </div>
        ) : !billingAvailable ? (
          <p role="status" className="text-sm text-muted-foreground">
            Payments are currently unavailable. Please come back shortly to pay
            and download your PDF.
          </p>
        ) : authorized && paymentState === "payment_pending" && !needsCard ? (
          <p role="status" className="text-sm text-muted-foreground">
            Your bank is confirming payment. Your PDF will be available once it
            succeeds.
          </p>
        ) : !declared ? (
          <DeclarationGate
            ownership={proof}
            heading="Confirm your declaration"
            intro="Check your figures, then confirm all four statements before continuing to secure payment."
            ctaLabel="Confirm and continue to payment"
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
            savedFeePence={9900}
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
                  Enter a replacement card, then pay £99 to download your PDF.
                </AlertDescription>
              </Alert>
            )}
            {paymentState === "payment_pending" && !needsCard ? (
              <p role="status" className="text-sm text-muted-foreground">
                Your bank is confirming payment. Your PDF will be available once
                it succeeds.
              </p>
            ) : (
              <CardMandateForm
                key={cardAttempt}
                ownership={proof}
                claimPence={calculatedRefundPence}
                onPay={async (paymentId, amountPence) => {
                  setReplacementPaymentId(paymentId);
                  if (amountPence !== 9900) {
                    setError("Please refresh to confirm the £99 download fee.");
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
      </Card>
      <ReturnCalculationExplanation rows={calculationRows} />
    </div>
  );
}
