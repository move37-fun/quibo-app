"use client";

import type { CaseContactDetails } from "@/lib/contact/case-details";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import { useReturnScopeAnswer } from "@/lib/return-scope/use-return-scope-answer";
import { AdditionalPagesQuestion } from "./AdditionalPagesQuestion";
import { OnlineFilingWalkthrough } from "./OnlineFilingWalkthrough";

/** A receipt can record this scope evidence, but never grants general case editing rights. */
export function ReceiptFilingGuide({
  handover,
  receiptToken,
  savedContactDetails,
}: {
  handover: OnlineHandover;
  receiptToken: string;
  savedContactDetails?: CaseContactDetails | null;
}) {
  const scopeAnswer = useReturnScopeAnswer({
    kind: "receipt",
    token: receiptToken,
  });
  const additionalPages = scopeAnswer.value;
  return (
    <div className="space-y-6">
      <AdditionalPagesQuestion
        value={additionalPages}
        onChange={scopeAnswer.change}
        disabled={scopeAnswer.disabled}
        loading={scopeAnswer.loading}
        saving={scopeAnswer.saving}
        error={scopeAnswer.error}
        onRetry={scopeAnswer.retry}
        savedContactDetails={savedContactDetails}
      />
      {scopeAnswer.keepTableMounted ? (
        <div
          className={!scopeAnswer.canOpenTable ? "invisible" : undefined}
          inert={!scopeAnswer.canOpenTable}
        >
          <OnlineFilingWalkthrough handover={handover} />
        </div>
      ) : additionalPages === null ? (
        <p className="text-sm text-muted-foreground">
          Answer the question above to open your filing guide.
        </p>
      ) : null}
    </div>
  );
}
