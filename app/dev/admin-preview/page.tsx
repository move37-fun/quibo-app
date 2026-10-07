import { notFound } from "next/navigation";
import { LeadActivity } from "@/components/admin/LeadActivity";
import { LeadAnswers } from "@/components/admin/LeadAnswers";
import { LeadProfilePanel } from "@/components/admin/LeadProfilePanel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buildLeadActivity } from "@/lib/admin/lead-activity";
import type { QuestionSubmission } from "@/lib/question-submissions/store";

export const dynamic = "force-dynamic";

/** Synthetic preview for reviewing admin styling without a customer session. */
export default function AdminPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  const submissions: QuestionSubmission[] = [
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
  ];
  submissions.push({
    id: "preview-token-submission",
    seq: 2,
    leadId: "preview-lead",
    profileId: null,
    taxYear: "2025/26",
    source: "questions",
    submittedAt: "2026-10-07T12:00:00Z",
    entries: [
      {
        type: "vehicle",
        vehicleId: "preview-vehicle",
        label: "Transit",
        kind: "van",
      },
    ],
  });
  const activity = buildLeadActivity("preview-lead", {
    customerName: "Preview lead",
    submissions,
    notes: [
      {
        id: "preview-note",
        body: "Called the lead. They will upload their remaining statements this week.",
        createdAt: "2026-10-07T11:00:00Z",
        authorName: "Alex",
      },
    ],
    auditTrail: [
      {
        id: "preview-audit",
        action: "message_sent",
        outcome: "failed",
        createdAt: "2026-10-07T10:00:00Z",
        actorName: "Sam",
        metadata: { channel: "sms" },
      },
    ],
    events: [
      {
        id: "preview-event",
        type: "filing_route_chosen",
        created_at: "2026-10-07T09:30:00Z",
        payload: { route: "post" },
      },
    ],
  });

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
      <div className="min-w-0 space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Activity</CardTitle>
          </CardHeader>
          <CardContent>
            <LeadActivity items={activity} />
          </CardContent>
        </Card>
        <LeadAnswers
          data={{
            answerStatus: "ready",
            proposalStatus: "none",
            expense: { status: "unavailable" },
            taxAnswers: [],
            vehicleAnswers: [],
            otherExpenseAnswers: [],
          }}
          submissions={submissions}
        />
      </div>
    </main>
  );
}
