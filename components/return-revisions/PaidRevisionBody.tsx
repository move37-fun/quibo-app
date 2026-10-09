import { notFound } from "next/navigation";
import { Card } from "@/components/ui/card";
import { ReturnCloseBody } from "@/components/upload/ReturnCloseBody";
import {
  authorizedCalculationRows,
  authorizedRefundPence,
} from "@/lib/filing/paid-return";
import {
  AMENDMENT_GUIDANCE,
  AMENDMENT_GUIDANCE_URL,
} from "@/lib/return-revisions/filing-guidance";
import type { OwnedRevisionCase } from "@/lib/return-revisions/ownership";
import { loadRevisionView } from "@/lib/return-revisions/view";
import { AmendReturnDialog } from "./AmendReturnDialog";
import { RevisionForm } from "./RevisionForm";
import { RevisionVersionList, revisionHref } from "./RevisionVersionList";
export async function paidRevisionBody(
  owner: OwnedRevisionCase,
  formHref: string,
  questionsHref: string,
  selector?: string,
) {
  const view = await loadRevisionView(owner, selector);
  if (view.kind === "error") {
    if (view.code === "not_found") notFound();
    return (
      <Card className="rounded-3xl p-6">
        <h2 className="text-xl font-semibold">
          We couldn't open this revision just now
        </h2>
        <p className="text-sm text-muted-foreground">
          Your saved answers and confirmed returns are still kept.
        </p>
        <a href={formHref} className="text-sm underline">
          Open original return
        </a>
      </Card>
    );
  }
  const versions = (
    <RevisionVersionList
      formHref={formHref}
      published={view.published}
      selectedId={view.selected?.id}
    />
  );
  const draftQuestions = revisionHref(
    questionsHref,
    view.activeDraft?.id ?? "",
  );
  if (view.kind === "draft" && view.selected?.status === "draft") {
    const candidate = view.candidate;
    return (
      <div className="space-y-6">
        {versions}
        {candidate && !("kind" in candidate) ? (
          <RevisionForm
            key={candidate.digest}
            ownership={owner.proof}
            draft={view.selected}
            candidate={candidate}
            previousRefundPence={view.previousRefundPence ?? 0}
            formHref={formHref}
            questionsHref={draftQuestions}
          />
        ) : (
          <Card className="rounded-3xl p-6">
            <h2 className="text-xl font-semibold">
              Your amendment needs a little more checking
            </h2>
            <p className="text-sm text-muted-foreground">
              Complete your questions and document review before confirming your
              revised return. No additional payment is required.
            </p>
            <a href={draftQuestions} className="underline">
              Continue revised answers
            </a>
            <a href={formHref} className="underline">
              Open original return
            </a>
          </Card>
        )}
      </div>
    );
  }
  const publication =
    view.selected?.status === "published" ? view.selected : null;
  const snapshot = publication?.snapshot ?? view.original;
  return (
    <div className="space-y-6">
      {versions}
      {publication && (
        <Card className="rounded-3xl p-6">
          <h2 className="text-xl font-semibold">
            Revision {publication.version}
          </h2>
          <p className="text-sm text-muted-foreground">
            Confirmed{" "}
            {new Date(publication.publishedAt).toLocaleDateString("en-GB", {
              timeZone: "UTC",
            })}
            . No additional payment required.
          </p>
          {publication.filingStatus === "filed" && (
            <>
              <p className="text-sm leading-relaxed">{AMENDMENT_GUIDANCE}</p>
              <a href={AMENDMENT_GUIDANCE_URL} className="text-sm underline">
                Read HMRC amendment guidance
              </a>
            </>
          )}
        </Card>
      )}
      <ReturnCloseBody
        ownership={owner.proof}
        reviewHref={questionsHref}
        revisionId={publication?.id}
        refundPence={authorizedRefundPence(snapshot)}
        calculationRows={authorizedCalculationRows(snapshot)}
        needsCard={false}
        feePence={null}
        billingAvailable={false}
        alreadyAuthorized
        initialPaymentState="ready"
      />
      {view.available ? (
        <Card className="rounded-3xl p-6">
          <h2 className="text-xl font-semibold">Need to change an answer?</h2>
          <p className="text-sm text-muted-foreground">
            Revisions for this tax year are included in your purchase. Your
            original and confirmed PDFs stay available.
          </p>
          {view.activeDraft ? (
            <a href={draftQuestions} className="text-sm underline">
              Continue my amendment
            </a>
          ) : (
            <AmendReturnDialog ownership={owner.proof} />
          )}
        </Card>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {view.unavailableReason === "archived_year" ? (
            <>
              New amendments for this archived tax year are unavailable. Your
              confirmed PDFs remain available above.
            </>
          ) : view.unavailableReason === "purchase_unavailable" ? (
            <>
              We need to verify your original purchase before enabling
              amendments. Your original PDF is still available above.{" "}
              <a href="mailto:hello@quibo.co.uk" className="underline">
                Contact Quibo support
              </a>
              .
            </>
          ) : (
            <>
              Amendments are temporarily unavailable. Your original PDF is still
              available above.
            </>
          )}
        </p>
      )}
    </div>
  );
}
