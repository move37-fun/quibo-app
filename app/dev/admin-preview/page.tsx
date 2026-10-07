import { notFound } from "next/navigation";
import { LeadAnswers } from "@/components/admin/LeadAnswers";
import { LeadProfilePanel } from "@/components/admin/LeadProfilePanel";

export const dynamic = "force-dynamic";

/** Synthetic preview for reviewing admin styling without a customer session. */
export default function AdminPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  return (
    <main className="mx-auto grid max-w-6xl gap-6 p-6 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="min-w-0">
        <LeadProfilePanel
          name="Preview lead"
          email="gabriel+arethafranklina1717@move37.fun"
          mobile="+44 (0) 7700 900123 extension 123456789"
          trade="Plumbing"
          captured="7 Oct 2026"
          documentCount={2}
          declarationCount={0}
        />
      </div>
      <LeadAnswers
        data={{
          answerStatus: "ready",
          proposalStatus: "none",
          expense: { status: "unavailable" },
          taxAnswers: [],
          vehicleAnswers: [],
          otherExpenseAnswers: [],
        }}
        submissions={[
          {
            id: "preview-submission",
            seq: 1,
            leadId: "preview-lead",
            profileId: null,
            taxYear: "2025/26",
            source: "capture",
            submittedAt: "2026-10-07T09:00:00Z",
            entries: [
              {
                type: "capture",
                questionId: "capture.monthly_pay_net_cis",
                value: 2800,
                prompt: "What's your average monthly pay?",
                questionVersion: "1",
                unit: "GBP_per_month_net_of_CIS",
              },
            ],
          },
        ]}
      />
    </main>
  );
}
