"use client";

import { useRouter } from "next/navigation";
import { DocumentUploadCard } from "@/components/upload/DocumentUploadCard";

/** Refresh the server-owned document list after the shared upload succeeds. */
export function DashboardDocumentsUpload({
  leadId,
  bankStatementsReceived,
  cisStatementsReceived,
}: {
  leadId: string;
  bankStatementsReceived: boolean;
  cisStatementsReceived: boolean;
}) {
  const router = useRouter();
  return (
    <DocumentUploadCard
      ownership={{ kind: "session", leadId }}
      bankStatementsReceived={bankStatementsReceived}
      cisStatementsReceived={cisStatementsReceived}
      onSubmitted={() => router.refresh()}
    />
  );
}
