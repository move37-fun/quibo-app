import { notFound } from "next/navigation";
import { ChatPanel } from "@/components/admin/ChatPanel";
import { ChatThread } from "@/components/admin/ChatThread";
import {
  type DocumentBatch,
  DocumentsTable,
} from "@/components/admin/DocumentsTable";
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

  const documents: DocumentBatch[] = [
    {
      id: "preview-cis",
      kind: "cis",
      receivedAt: "2026-10-07T09:00:00Z",
      files: [
        {
          name: "September CIS statement.pdf",
          path: "fixture/cis.pdf",
          type: "application/pdf",
          size: 240000,
        },
      ],
      parse: {
        readFailed: false,
        files: [
          {
            name: "September CIS statement.pdf",
            path: "fixture/cis.pdf",
            status: "reconciled",
            reconCode: null,
            detail: null,
          },
        ],
      },
      categorization: "CIS statement (not expense categorisation)",
      actions: null,
    },
    {
      id: "preview-bank",
      kind: "statement",
      receivedAt: "2026-10-07T10:00:00Z",
      account: "Current account",
      files: [
        {
          name: "October bank statement.pdf",
          documentId: "11111111-1111-4111-8111-111111111111",
          processingHold: {
            id: "44444444-4444-4444-8444-444444444444",
            reason: "uncertain_ai",
            detectedAt: "2026-10-22T12:00:00Z",
          },
          path: "fixture/bank.pdf",
          type: "application/pdf",
          size: 520000,
          sourceType: "bank",
        },
        {
          name: "October credit card statement.pdf",
          path: "fixture/card.pdf",
          type: "application/pdf",
          size: 125000,
          sourceType: "credit_card",
        },
      ],
      parse: {
        readFailed: false,
        files: [
          {
            name: "October bank statement.pdf",
            path: "fixture/bank.pdf",
            status: "unparsed",
            reconCode: null,
            detail: null,
          },
          {
            name: "October credit card statement.pdf",
            path: "fixture/card.pdf",
            status: "failed",
            reconCode: "balance_mismatch",
            detail: "Closing balance differs",
          },
        ],
      },
      categorization: "Not categorised",
      actions: null,
    },
  ];

  return (
    <main className="mx-auto grid max-w-6xl gap-6 p-6 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="min-w-0">
        <LeadProfilePanel
          name="Preview lead"
          email="gabriel+arethafranklina1717@move37.fun"
          mobile="+44 (0) 7700 900123 extension 123456789"
          trade="Plumbing"
          captured="7 Oct 2026"
          documentCount={3}
          declarationCount={0}
        />
      </div>
      <div className="min-w-0 space-y-4">
        <div className="space-y-3">
          <h2 className="text-base font-semibold">
            WhatsApp link click status preview
          </h2>
          <ChatPanel variant="lead" className="flex flex-col">
            <ChatThread
              contact="+447700900123"
              leadName="Preview lead"
              initialMessages={[
                {
                  id: "preview-whatsapp-unclicked",
                  direction: "outbound",
                  channel: "whatsapp",
                  body: "Your Quibo link: https://example.com/go/preview-link-one",
                  status: "delivered",
                  sent_at: "2026-10-30T10:00:00Z",
                  handled_at: null,
                  linkClickStatus: "no_click_recorded",
                  firstClickedAt: null,
                },
                {
                  id: "preview-whatsapp-clicked",
                  direction: "outbound",
                  channel: "whatsapp",
                  body: "Here is your Quibo link again: https://example.com/go/preview-link-two",
                  status: "delivered",
                  sent_at: "2026-10-30T10:10:00Z",
                  handled_at: null,
                  linkClickStatus: "click_recorded",
                  firstClickedAt: "2026-10-30T10:12:00Z",
                },
              ]}
              windowOpen={false}
              canReply={false}
            />
          </ChatPanel>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Documents</CardTitle>
          </CardHeader>
          <CardContent>
            <DocumentsTable batches={documents} parsingEnabled />
          </CardContent>
        </Card>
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
