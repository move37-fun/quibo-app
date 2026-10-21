"use client";

import type { OnlineHandover } from "@/lib/filing/online-handover";
import { useReturnScopeAnswer } from "@/lib/return-scope/use-return-scope-answer";
import { AdditionalPagesQuestion } from "./AdditionalPagesQuestion";
import { OnlineFilingTable } from "./OnlineFilingTable";
import { OnlineFilingWalkthrough } from "./OnlineFilingWalkthrough";

/** A receipt can record this scope evidence, but never grants general case editing rights. */
export function ReceiptFilingGuide({
  handover,
  receiptToken,
}: {
  handover: OnlineHandover;
  receiptToken: string;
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
      />
      {scopeAnswer.keepTableMounted ? (
        <div
          className={!scopeAnswer.canOpenTable ? "invisible" : undefined}
          inert={!scopeAnswer.canOpenTable}
        >
          <OnlineFilingTable handover={handover} />
          <OnlineFilingWalkthrough handover={handover} />
        </div>
      ) : additionalPages === null ? (
        <p className="text-sm text-muted-foreground">
          Answer the question above to open your filing table.
        </p>
      ) : null}
    </div>
  );
}
