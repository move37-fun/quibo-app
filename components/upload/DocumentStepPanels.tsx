"use client";

import { useState } from "react";
import { DocumentUploadCard } from "@/components/upload/DocumentUploadCard";
import { ParseProgressList } from "@/components/upload/ParseProgressList";

export function DocumentStepPanels({
  token,
  taxYear,
  nextHref,
  documentUploadHref,
  reviewHref,
  statementBatchReceived,
}: {
  token: string;
  taxYear: string | null;
  nextHref?: string | null;
  documentUploadHref?: string;
  reviewHref?: string;
  statementBatchReceived: boolean;
}) {
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <>
      <div className="mb-10">
        <ParseProgressList
          key={refreshKey}
          token={token}
          taxYear={taxYear}
          nextHref={nextHref}
          documentUploadHref={documentUploadHref}
        />
      </div>
      <div id="bank-statements" className="scroll-mt-4">
        <DocumentUploadCard
          token={token}
          reviewHref={reviewHref}
          bankStatementsReceived={statementBatchReceived}
          onSubmitted={() => setRefreshKey((current) => current + 1)}
        />
      </div>
    </>
  );
}
