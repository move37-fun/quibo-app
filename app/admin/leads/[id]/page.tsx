import { AiAdmissionStatusCard } from "@/components/admin/AiAdmissionStatusCard";
import { AiProcessingCostCard } from "@/components/admin/AiProcessingCostCard";
import { LeadConsentEvidence } from "@/components/admin/LeadConsentEvidence";
import { loadLeadAiAdmissionStatus } from "@/lib/admin/ai-admission-status";
import { loadLeadAiCosts } from "@/lib/admin/ai-costs";
import { displayTradeFor } from "@/lib/admin/capture-answers";
import type { ConsentProvenance } from "@/lib/leads/consent-provenance";
/**
 * Lead detail — a lead joined to its CIS documents, bank-statement batches,
 * payments, declarations, WhatsApp/SMS thread, and analytics events.
 *
 * Mostly read-only: owner assignment and notes are the write surfaces,
 * via /api/admin/leads/[id]*. Everything else observes.
 *
 * Files open via short-lived signed URLs (FileLink).
 */

import {
  CreditCard,
  FileCheck2,
  FileText,
  Link2,
  MessageCircle,
  NotebookPen,
  ShieldCheck,
  User,
} from "lucide-react";
import { notFound } from "next/navigation";
import { ChatThread } from "@/components/admin/ChatThread";
import { loadDocumentBatches } from "@/components/admin/DocumentsView";
import { LeadActivity } from "@/components/admin/LeadActivity";
import { LeadAnswers } from "@/components/admin/LeadAnswers";
import LeadDetailTabs from "@/components/admin/LeadDetailTabs";
import {
  type DocumentBatch,
  LeadDocuments,
} from "@/components/admin/LeadDocuments";
import { LeadJourneyCard } from "@/components/admin/LeadJourneyCard";
import { LeadNotes } from "@/components/admin/LeadNotes";
import { LeadProfilePanel } from "@/components/admin/LeadProfilePanel";
import { LeadWorkflowCard } from "@/components/admin/LeadWorkflowCard";
import { PageHeader } from "@/components/admin/PageHeader";
import { ReturnScopeHistory } from "@/components/admin/ReturnScopeHistory";
import { SectionTitle } from "@/components/admin/SectionTitle";
import { UploadLinkButton } from "@/components/admin/UploadLinkButton";
import { WhatsAppOptInControl } from "@/components/admin/WhatsAppOptInControl";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { displayNameFor } from "@/lib/admin/display-name";
import { loadAllAdminDocumentsForLead } from "@/lib/admin/documents";
import { buildLeadActivity } from "@/lib/admin/lead-activity";
import { loadAdminLeadAnswers } from "@/lib/admin/lead-answers-data";
import { getLeadDetail } from "@/lib/admin/lead-detail";
import { visitedStationsFrom } from "@/lib/admin/lead-journey-source";
import { listAdminProfiles, MAX_NOTE_LENGTH } from "@/lib/admin/lead-workflow";
import { statusStyle } from "@/lib/admin/status";
import { leadJourneyFrom } from "@/lib/journey/lead-journey";
import { getReturnScopeStore } from "@/lib/return-scope/store";
import { loadClickStatuses } from "@/lib/whatsapp/click-status";
import { isSmsConfigured } from "@/lib/whatsapp/send";

export const dynamic = "force-dynamic";

const dtFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function fmt(value: unknown): string {
  if (value === null || value === undefined || value === "") return "–";
  return String(value);
}

function fmtDate(value: unknown): string {
  if (!value) return "–";
  return dtFmt.format(new Date(String(value)));
}

/** A labelled read-only field. */
function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  );
}

function YesNo({ value }: { value: unknown }) {
  return (
    <Badge variant={value ? "default" : "secondary"}>
      {value ? "Yes" : "No"}
    </Badge>
  );
}

/** Coloured status badge (payment/declaration states) via lib/admin/status.ts. */
function StatusBadge({ value }: { value: unknown }) {
  const s = statusStyle(value);
  const Icon = s.icon;
  return (
    <Badge variant={s.variant}>
      <Icon />
      {s.label}
    </Badge>
  );
}

export default async function LeadDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  const tabOptions = [
    "overview",
    "answers",
    "documents",
    "payments",
    "messages",
    "activity",
  ];
  const activeTab = tab && tabOptions.includes(tab) ? tab : "overview";
  // The admin list feeds the owner picker; it isn't lead-specific, so it stays out
  // of the lead aggregator and is fetched alongside it.
  const [detail, admins] = await Promise.all([
    getLeadDetail(id),
    listAdminProfiles(),
  ]);
  if (!detail) notFound();
  const scopeHistory =
    (await getReturnScopeStore()?.history(id)) ?? "unavailable";
  const aiCosts = await loadLeadAiCosts(id);
  const aiAdmission = await loadLeadAiAdmissionStatus(id);
  const verifiedProfileId = detail.lead.verified_profile_id;
  const leadAnswers = await loadAdminLeadAnswers({
    leadId: id,
    taxYear:
      typeof detail.lead.tax_year === "string" ? detail.lead.tax_year : "",
    owner:
      typeof verifiedProfileId === "string" && verifiedProfileId.length > 0
        ? { kind: "profile", profileId: verifiedProfileId }
        : { kind: "lead", leadId: id },
  });

  const {
    lead,
    cisDocuments,
    payments,
    declarations,
    messages,
    events,
    submissions,
    notes,
    auditTrail,
    waContact,
    waWindowOpen,
    importBatch,
    artifacts,
  } = detail;
  const clickStatuses = await loadClickStatuses(
    messages.map((message) => ({
      id: String(message.id),
      direction: String(message.direction),
      channel: (message.channel as string) ?? null,
    })),
  );

  const trade = displayTradeFor(
    submissions,
    typeof lead.product === "string" ? lead.product : null,
  );

  // Resolve owner ids to display names once, server-side.
  const owners = admins.map((a) => ({ id: a.id, name: displayNameFor(a) }));
  const activity = buildLeadActivity(id, {
    customerName: typeof lead.name === "string" ? lead.name : null,
    notes,
    auditTrail,
    events,
    submissions,
  });

  // Identity uploads consume a link; files-only uploads keep it usable.
  const now = Date.now();
  const liveLinks = cisDocuments.filter(
    (d) =>
      !d.identityClaimed &&
      d.tokenExpiresAt !== null &&
      new Date(d.tokenExpiresAt).getTime() > now,
  );
  const liveUploadLinks = liveLinks.length;

  // Both admin views now read the canonical file inventory.
  let documentsUnavailable = false;
  let documentBatches: DocumentBatch[] = [];
  try {
    documentBatches = await loadDocumentBatches(
      await loadAllAdminDocumentsForLead(String(lead.id)),
      aiAdmission ?? [],
    );
  } catch {
    documentsUnavailable = true;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={User}
        title={fmt(lead.name)}
        description={
          <span className="font-mono text-xs">{String(lead.id)}</span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {lead.is_test === true && <Badge variant="warning">Test</Badge>}
            <Badge variant="outline">{fmt(trade)}</Badge>
            <Badge variant={lead.consent ? "default" : "secondary"}>
              {lead.consent ? "Consented" : "No consent"}
            </Badge>
          </div>
        }
      />

      {/* The profile panel and tabs follow the supplied User View block's layout.
          Every control below is backed by this lead's real records and routes. */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="space-y-4 xl:sticky xl:top-6">
          <LeadProfilePanel
            name={typeof lead.name === "string" ? lead.name : null}
            email={typeof lead.email === "string" ? lead.email : null}
            mobile={typeof lead.mobile === "string" ? lead.mobile : null}
            trade={trade}
            captured={fmtDate(lead.created_at)}
            documentCount={documentBatches.reduce(
              (count, batch) =>
                count + batch.files.filter((file) => file.documentId).length,
              0,
            )}
            declarationCount={declarations.length}
          />
          <LeadWorkflowCard
            leadId={String(lead.id)}
            assignedTo={(lead.assigned_to as string) ?? null}
            owners={owners}
          />
        </aside>

        <LeadDetailTabs activeTab={activeTab}>
          <div className="overflow-x-auto overflow-y-hidden">
            <TabsList className="w-max min-w-full justify-start">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="answers">Answers</TabsTrigger>
              <TabsTrigger value="documents">Documents</TabsTrigger>
              <TabsTrigger value="payments">Payments</TabsTrigger>
              <TabsTrigger value="messages">Messages</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="overview" className="space-y-4">
            {/* Journey — how far this lead got, including a step opened but not
            completed, which no artefact-based card below can show. */}
            <LeadJourneyCard
              stations={leadJourneyFrom(
                artifacts
                  ? { kind: "known", artifacts }
                  : { kind: "unreadable" },
                visitedStationsFrom(events),
              )}
            />

            <AiProcessingCostCard leadId={id} initialData={aiCosts} />
            <AiAdmissionStatusCard rows={aiAdmission} />

            {/* Contact & capture — full width, the primary summary. */}
            <Card>
              <CardHeader>
                <SectionTitle icon={User}>Contact &amp; capture</SectionTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  <Field label="Trade" value={fmt(trade)} />
                  <Field label="Source" value={fmt(lead.source)} />
                  {/* Separate from Source: imports share one channel but differ by campaign. */}
                  <Field label="Campaign" value={fmt(lead.campaign)} />
                  <Field label="Tax year" value={fmt(lead.tax_year)} />
                  <Field label="Ref" value={fmt(lead.ref)} />
                  <Field label="Session" value={fmt(lead.session_id)} />
                </dl>
              </CardContent>
            </Card>

            {/* Consent & provenance — the consent fields live HERE and not in the summary
            above, so there is one place that answers "what are we relying on to hold
            this person's data". */}
            <Card>
              <CardHeader>
                <SectionTitle icon={ShieldCheck}>
                  Consent &amp; provenance
                </SectionTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  <Field
                    label="Consent"
                    value={<YesNo value={lead.consent} />}
                  />
                  <Field
                    label="Obtained via"
                    value={fmt(lead.consent_method)}
                  />
                  <Field label="Given at" value={fmtDate(lead.consent_at)} />
                  <Field
                    label="Our wording version"
                    value={fmt(lead.consent_statement_version)}
                  />
                  <Field
                    label="Platform evidence id"
                    value={
                      lead.consent_evidence_ref ? (
                        <span className="font-mono text-xs break-all">
                          {String(lead.consent_evidence_ref)}
                        </span>
                      ) : (
                        "–"
                      )
                    }
                  />
                  <Field
                    label="WhatsApp"
                    value={
                      <WhatsAppOptInControl
                        leadId={String(lead.id)}
                        value={
                          typeof lead.whatsapp_opt_in === "boolean"
                            ? lead.whatsapp_opt_in
                            : null
                        }
                      />
                    }
                  />
                </dl>

                {lead.consent_provenance ? (
                  <LeadConsentEvidence
                    evidence={lead.consent_provenance as ConsentProvenance}
                  />
                ) : importBatch ? (
                  <LeadConsentEvidence
                    evidence={{
                      statement:
                        (importBatch.consent_statement as string | null) ??
                        null,
                      statementSource: String(
                        importBatch.consent_statement_source,
                      ),
                      privacyNoticeUrl:
                        (importBatch.privacy_notice_url as string | null) ??
                        null,
                      formId: (importBatch.form_id as string | null) ?? null,
                      formName:
                        (importBatch.form_name as string | null) ?? null,
                      campaignId:
                        (importBatch.campaign_id as string | null) ?? null,
                      campaignName:
                        (importBatch.campaign_name as string | null) ?? null,
                      channel: String(importBatch.platform),
                      whatsappNamedInConsent:
                        typeof importBatch.whatsapp_named_in_consent ===
                        "boolean"
                          ? importBatch.whatsapp_named_in_consent
                          : null,
                      configVersion: null,
                    }}
                  />
                ) : null}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="answers">
            <LeadAnswers data={leadAnswers} submissions={submissions} />
            <ReturnScopeHistory records={scopeHistory} />
          </TabsContent>

          <TabsContent value="payments" className="space-y-4">
            {/* Payments */}
            <Card>
              <CardHeader>
                <SectionTitle icon={CreditCard} count={payments.length}>
                  Payments
                </SectionTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {payments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No payments.</p>
                ) : (
                  payments.map((p) => (
                    <div
                      key={String(p.id)}
                      className="rounded-md border border-border p-3"
                    >
                      <dl className="grid grid-cols-2 gap-2">
                        <Field
                          label="Status"
                          value={<StatusBadge value={p.status} />}
                        />
                        <Field
                          label="Amount"
                          value={
                            p.amount_pence != null
                              ? `£${(Number(p.amount_pence) / 100).toFixed(2)}`
                              : "–"
                          }
                        />
                        <Field label="Cohort" value={fmt(p.cohort)} />
                        <Field label="Created" value={fmtDate(p.created_at)} />
                        <Field
                          label="PaymentIntent"
                          value={
                            <span className="font-mono text-xs">
                              {fmt(p.stripe_payment_intent_id)}
                            </span>
                          }
                        />
                        <Field label="Error" value={fmt(p.last_error)} />
                      </dl>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="documents" className="grid gap-4 2xl:grid-cols-2">
            {/* Link management is separate from document processing. */}
            <Card className="2xl:col-span-2">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <SectionTitle icon={Link2}>Links</SectionTitle>
                  <UploadLinkButton
                    leadId={String(lead.id)}
                    liveLinks={liveUploadLinks}
                  />
                </div>
              </CardHeader>
              {liveUploadLinks > 0 ? (
                <CardContent>
                  <dl className="flex flex-wrap gap-4">
                    {liveLinks.map((doc, index) => (
                      <Field
                        key={doc.id}
                        label={
                          liveUploadLinks === 1
                            ? "Upload link expires"
                            : `Link ${index + 1} expires`
                        }
                        value={fmtDate(doc.tokenExpiresAt)}
                      />
                    ))}
                  </dl>
                </CardContent>
              ) : null}
            </Card>
            <Card className="2xl:col-span-2">
              <CardHeader>
                <SectionTitle icon={FileText}>Documents</SectionTitle>
                <p className="text-sm text-muted-foreground">
                  CIS, bank and credit card statements. Open a filename to view
                  the file, or select Details for AI processing and actions.
                </p>
              </CardHeader>
              <CardContent>
                {documentsUnavailable ? (
                  <p role="alert" className="text-sm text-destructive">
                    Couldn't load all documents. Reload to try again.
                  </p>
                ) : null}
                <LeadDocuments
                  batches={documentBatches}
                  parsingEnabled={AI_PARSE_ENABLED}
                />
              </CardContent>
            </Card>

            {/* Declarations */}
            <Card>
              <CardHeader>
                <SectionTitle icon={FileCheck2} count={declarations.length}>
                  Declarations
                </SectionTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {declarations.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No declarations.
                  </p>
                ) : (
                  declarations.map((d) => (
                    <div
                      key={String(d.id)}
                      className="rounded-md border border-border p-3"
                    >
                      <dl className="grid grid-cols-2 gap-2">
                        <Field
                          label="Declared"
                          value={fmtDate(d.declared_at)}
                        />
                        <Field
                          label="Version"
                          value={fmt(d.declaration_version)}
                        />
                        <Field
                          label="Accurate"
                          value={<YesNo value={d.confirm_accurate} />}
                        />
                        <Field
                          label="Responsible"
                          value={
                            <YesNo value={d.confirm_personally_responsible} />
                          }
                        />
                        <Field
                          label="Checked"
                          value={
                            <YesNo value={d.confirm_checked_income_expenses} />
                          }
                        />
                        <Field
                          label="Complete"
                          value={<YesNo value={d.confirm_nothing_omitted} />}
                        />
                      </dl>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="messages">
            {/* Conversation */}
            <Card>
              <CardHeader>
                <SectionTitle icon={MessageCircle} count={messages.length}>
                  WhatsApp / SMS
                </SectionTitle>
              </CardHeader>
              <CardContent>
                {/* Long template previews must remain reachable inside the fixed-height card. */}
                <div className="h-96 overflow-y-auto">
                  <ChatThread
                    contact={waContact}
                    leadId={String(lead.id)}
                    // narrowed from `unknown` — `lead` is a Record<string, unknown>
                    leadName={typeof lead.name === "string" ? lead.name : null}
                    // No leadHref: this card lives ON the lead's own page, so a "View
                    // lead" link back to it would be self-referential. ChatThread's
                    // header itself is gated on `contact` being non-null, which is
                    // false for every lead with no WhatsApp thread — the common case.
                    windowOpen={waWindowOpen}
                    // Without this the prop defaults to false, so `canSendOnChannel` was
                    // false for SMS and the channel picker had nothing to fall back to —
                    // the composer offered WhatsApp only and refused it out of window,
                    // leaving no way to reach the subbie at all. /admin/whatsapp has always
                    // passed it; this page simply never did. TWILIO_SMS_FROM is set in both
                    // environments, so this is the whole fix.
                    smsConfigured={isSmsConfigured()}
                    canReply={Boolean(waContact)}
                    initialMessages={messages.map((m) => ({
                      id: String(m.id),
                      direction: m.direction as "inbound" | "outbound",
                      channel: (m.channel as string) ?? null,
                      body: (m.body as string) ?? null,
                      status: (m.status as string) ?? null,
                      sent_at: (m.sent_at as string) ?? null,
                      handled_at: (m.handled_at as string) ?? null,
                      linkClickStatus: clickStatuses[String(m.id)]?.status,
                      firstClickedAt:
                        clickStatuses[String(m.id)]?.firstClickedAt,
                    }))}
                  />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="activity" className="space-y-4">
            <Card>
              <CardHeader>
                <SectionTitle icon={NotebookPen} count={activity.length}>
                  Activity
                </SectionTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <LeadNotes
                  leadId={String(lead.id)}
                  maxLength={MAX_NOTE_LENGTH}
                />
                <LeadActivity items={activity} />
              </CardContent>
            </Card>
          </TabsContent>
        </LeadDetailTabs>
      </div>
    </div>
  );
}
