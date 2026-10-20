"use client";

import { useState } from "react";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import { AdditionalPagesQuestion } from "./AdditionalPagesQuestion";
import { OnlineFilingTable } from "./OnlineFilingTable";
import { OnlineFilingWalkthrough } from "./OnlineFilingWalkthrough";

/** A receipt can read a purchase, but never grants case ownership or upload permissions. */
export function ReceiptFilingGuide({ handover }: { handover: OnlineHandover }) {
  const [additionalPages, setAdditionalPages] = useState<"yes" | "no" | null>(
    null,
  );
  return (
    <div className="space-y-6">
      <AdditionalPagesQuestion
        value={additionalPages}
        onChange={setAdditionalPages}
      />
      {additionalPages === "no" ? (
        <>
          <OnlineFilingTable handover={handover} />
          <OnlineFilingWalkthrough handover={handover} />
        </>
      ) : additionalPages === null ? (
        <p className="text-sm text-muted-foreground">
          Answer the question above to open your filing table.
        </p>
      ) : null}
    </div>
  );
}
