import { notFound, redirect } from "next/navigation";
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
import { RevisionVersionList } from "./RevisionVersionList";
export async function paidRevisionBody(
  owner: OwnedRevisionCase,
  formHref: string,
  questionsHref: string,
  selector?: string,
) {
  const view = await loadRevisionView(owner, selector);
  // Old draft bookmarks lead to the completed original, without editable controls.
  if (view.kind === "draft") redirect(formHref);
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
  // Draft selectors no longer reopen editing. Confirmed versions remain downloadable.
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
        filed={publication?.filingStatus === "filed"}
        refundPence={authorizedRefundPence(snapshot)}
        calculationRows={authorizedCalculationRows(snapshot)}
        needsCard={false}
        feePence={null}
        billingAvailable={false}
        alreadyAuthorized
        initialPaymentState="ready"
      />
    </div>
  );
}
