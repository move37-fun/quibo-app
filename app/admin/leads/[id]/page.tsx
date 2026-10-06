/**
 * Lead detail — a lead joined to its CIS documents, bank-statement batches,
 * payments, declarations, WhatsApp/SMS thread, and analytics events.
 *
 * Mostly read-only: owner assignment and notes are the write surfaces,
 * via /api/admin/leads/[id]*. Everything else observes.
 *
 * PII: CIS UTR/NI are shown only as "Provided / Not provided" badges (see
 * lib/admin/lead-detail.ts). Files open via short-lived signed URLs (FileLink).
 */

import {
  CreditCard,
  FileCheck2,
  FileText,
  Landmark,
  MessageCircle,
  NotebookPen,
  ScrollText,
  ShieldCheck,
  User,
  Waypoints,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CategorizeButton } from "@/components/admin/CategorizeButton";
import { ChatThread } from "@/components/admin/ChatThread";
import { FileLink } from "@/components/admin/FileLink";
import { LeadAnswers } from "@/components/admin/LeadAnswers";
import { LeadJourneyCard } from "@/components/admin/LeadJourneyCard";
import { LeadNotes } from "@/components/admin/LeadNotes";
import { LeadProfilePanel } from "@/components/admin/LeadProfilePanel";
import { LeadWorkflowCard } from "@/components/admin/LeadWorkflowCard";
import { PageHeader } from "@/components/admin/PageHeader";
import { ParseRunner } from "@/components/admin/ParseRunner";
import { SectionTitle } from "@/components/admin/SectionTitle";
import { StatementParseRunner } from "@/components/admin/StatementParseRunner";
import { UploadLinkButton } from "@/components/admin/UploadLinkButton";
import { WhatsAppOptInControl } from "@/components/admin/WhatsAppOptInControl";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Timeline,
  TimelineContent,
  TimelineDot,
  TimelineHeading,
  TimelineItem,
  TimelineLine,
} from "@/components/ui/timeline";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { EXPENSE_CATEGORIZE_ENABLED } from "@/config/expense-categorize";
import { displayNameFor } from "@/lib/admin/display-name";
import { loadAdminLeadAnswers } from "@/lib/admin/lead-answers-data";
import {
  type BankFile,
  categorizeDisabledReason,
  getLeadDetail,
} from "@/lib/admin/lead-detail";
import { visitedStationsFrom } from "@/lib/admin/lead-journey-source";
import { listAdminProfiles, MAX_NOTE_LENGTH } from "@/lib/admin/lead-workflow";
import { statusStyle } from "@/lib/admin/status";
import { leadJourneyFrom } from "@/lib/journey/lead-journey";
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

/**
 * "file_opened" → "File opened". Sentence case rather than the Title Case that
 * statusStyle applies: these are actions in a sentence-like line, not status badges.
 */
function actionLabel(action: string): string {
  const words = action.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // The admin list feeds the owner picker; it isn't lead-specific, so it stays out
  // of the lead aggregator and is fetched alongside it.
  const [detail, admins] = await Promise.all([
    getLeadDetail(id),
    listAdminProfiles(),
  ]);
  if (!detail) notFound();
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
    bankStatements,
    bankParse,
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

  // Resolve owner ids to display names once, server-side.
  const owners = admins.map((a) => ({ id: a.id, name: displayNameFor(a) }));

  // Upload links already outstanding: minted, not yet submitted, not yet expired. Derived
  // from the rows this page already loaded — no extra query. Computed on the server and
  // passed as a number so the "now" comparison can't hydrate differently in the browser.
  //
  // CORRECT AS-IS — deliberately checks `submittedAt` ONLY, not `statementsReceivedAt`.
  // This is not a missed reader of the two-marker split documented in
  // .claude/rules/document-intake.md: it asks a different question ("is the token still
  // live and the identity-bearing submission still outstanding?"), not "have any
  // documents arrived?". A files-only batch via the `"cis"` step never claims the token,
  // so the link genuinely is still live and the identity submission genuinely is still
  // outstanding regardless of statementsReceivedAt. Do not add it here.
  const now = Date.now();
  const liveUploadLinks = cisDocuments.filter(
    (d) =>
      d.submittedAt === null &&
      d.tokenExpiresAt !== null &&
      new Date(d.tokenExpiresAt).getTime() > now,
  ).length;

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
            <Badge variant="outline">{fmt(lead.product)}</Badge>
            <Badge variant={lead.consent ? "default" : "secondary"}>
              {lead.consent ? "Consented" : "No consent"}
            </Badge>
          </div>
        }
      />

      {/* The profile panel and tabs follow the supplied User View block's layout.
          Every control below is backed by this lead's real records and routes. */}
      <div className="grid items-start gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="space-y-4 xl:sticky xl:top-6">
          <LeadProfilePanel
            name={typeof lead.name === "string" ? lead.name : null}
            email={typeof lead.email === "string" ? lead.email : null}
            mobile={typeof lead.mobile === "string" ? lead.mobile : null}
            trade={typeof lead.product === "string" ? lead.product : null}
            captured={fmtDate(lead.created_at)}
            documentCount={
              cisDocuments.filter(
                (doc) => doc.submittedAt || doc.statementsReceivedAt,
              ).length + bankStatements.length
            }
            declarationCount={declarations.length}
          />
          <LeadWorkflowCard
            leadId={String(lead.id)}
            assignedTo={(lead.assigned_to as string) ?? null}
            owners={owners}
          />
        </aside>

        <Tabs defaultValue="overview" className="min-w-0 gap-5">
          <div className="overflow-x-auto border-b">
            <TabsList variant="line" className="w-max min-w-full justify-start">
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

            {/* Contact & capture — full width, the primary summary. */}
            <Card>
              <CardHeader>
                <SectionTitle icon={User}>Contact &amp; capture</SectionTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  <Field label="Trade" value={fmt(lead.product)} />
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

                {importBatch ? (
                  <div className="border-t pt-4">
                    <p className="text-muted-foreground mb-3 text-xs">
                      Imported cohort: provenance below is recorded once for the
                      whole batch.
                    </p>
                    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                      <Field label="Cohort" value={fmt(importBatch.cohort)} />
                      <Field
                        label="Platform"
                        value={fmt(importBatch.platform)}
                      />
                      <Field label="Form" value={fmt(importBatch.form_name)} />
                      <Field
                        label="Form id"
                        value={
                          <span className="font-mono text-xs break-all">
                            {fmt(importBatch.form_id)}
                          </span>
                        }
                      />
                      <Field
                        label="Campaign id"
                        value={
                          <span className="font-mono text-xs break-all">
                            {fmt(importBatch.campaign_id)}
                          </span>
                        }
                      />
                      <Field
                        label="Imported by"
                        value={fmt(importBatch.imported_by)}
                      />
                      <Field
                        label="Imported at"
                        value={fmtDate(importBatch.imported_at)}
                      />
                      <Field
                        label="Leads in batch"
                        value={fmt(importBatch.row_count)}
                      />
                      <Field
                        label="Export file"
                        value={fmt(importBatch.export_filename)}
                      />
                      <Field
                        label="Export SHA-256"
                        value={
                          importBatch.export_sha256 ? (
                            <span className="font-mono text-xs break-all">
                              {String(importBatch.export_sha256)}
                            </span>
                          ) : (
                            "–"
                          )
                        }
                      />
                    </dl>

                    {/* The wording itself. When it was never captured, say so plainly
                    rather than leaving a blank that reads as "nothing to see". */}
                    <div className="mt-4 space-y-1">
                      <p className="text-muted-foreground text-xs">
                        Wording shown (
                        {fmt(importBatch.consent_statement_source)})
                      </p>
                      {importBatch.consent_statement ? (
                        <blockquote className="bg-muted/50 rounded-md border p-3 text-sm">
                          {String(importBatch.consent_statement)}
                        </blockquote>
                      ) : (
                        <p className="text-sm">
                          Not captured: the verbatim wording for this cohort was
                          not recorded at import and cannot be reconstructed
                          from the export.
                        </p>
                      )}
                      {importBatch.notes ? (
                        <p className="text-muted-foreground pt-1 text-xs">
                          {String(importBatch.notes)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="answers">
            <LeadAnswers data={leadAnswers} submissions={submissions} />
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
            {/* CIS documents — plus the mint, since the row it creates lands in this card. */}
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SectionTitle icon={FileText} count={cisDocuments.length}>
                    CIS documents
                  </SectionTitle>
                  <UploadLinkButton
                    leadId={String(lead.id)}
                    liveLinks={liveUploadLinks}
                  />
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {cisDocuments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No CIS documents.
                  </p>
                ) : (
                  cisDocuments.map((d) => (
                    <div
                      key={d.id}
                      className="rounded-md border border-border p-3"
                    >
                      <dl className="grid grid-cols-2 gap-2">
                        <Field
                          label="UTR"
                          value={
                            <Badge
                              variant={d.utrProvided ? "default" : "secondary"}
                            >
                              {d.utrProvided ? "Provided" : "Not provided"}
                            </Badge>
                          }
                        />
                        <Field
                          label="NI number"
                          value={
                            <Badge
                              variant={d.niProvided ? "default" : "secondary"}
                            >
                              {d.niProvided ? "Provided" : "Not provided"}
                            </Badge>
                          }
                        />
                        <Field
                          label="Submitted"
                          value={fmtDate(d.submittedAt)}
                        />
                        {/* Separate from "Submitted": this stamps when files-only statements
                        arrived via the in-calculator step, which does not claim the token
                        and never touches submitted_at. Lets an operator tell a files-only
                        upload apart from a full identity-bearing submission (spec §4.5). */}
                        <Field
                          label="Documents received"
                          value={fmtDate(d.statementsReceivedAt)}
                        />
                        <Field
                          label="Expires"
                          value={fmtDate(d.tokenExpiresAt)}
                        />
                      </dl>
                      {d.files.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {d.files.map((f) => (
                            <FileLink
                              key={f.path}
                              bucket="cis-statements"
                              path={f.path}
                              name={f.name}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="mt-2 text-xs text-muted-foreground">
                          No files.
                        </p>
                      )}
                      {/* The parse trigger renders ONLY while the transport is enabled: the
                      route 404s when AI_PARSE_ENABLED is unset, so a visible control
                      would assert a capability this environment lacks. Same gate as the
                      Bank statements card above — one flag, one disclosure decision, now
                      two routes. ALSO requires something to show: a minted-but-unclaimed
                      upload link has files: [] and readFailed: false, which is 46 of 47
                      cis_documents rows on quibo-live — rendering the runner's border,
                      divider and "AI parse" label there is noise on nearly every real row. */}
                      {AI_PARSE_ENABLED &&
                      d.parse &&
                      (d.parse.files.length > 0 || d.parse.readFailed) ? (
                        <ParseRunner
                          endpoint={`/api/admin/cis-documents/${d.id}/parse`}
                          files={d.parse.files}
                          readFailed={d.parse.readFailed}
                        />
                      ) : null}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            {/* Bank statements */}
            <Card>
              <CardHeader>
                <SectionTitle icon={Landmark} count={bankStatements.length}>
                  Bank statements
                </SectionTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {bankStatements.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No bank statements.
                  </p>
                ) : (
                  bankStatements.map((b) => {
                    const files = Array.isArray(b.files)
                      ? (b.files as BankFile[])
                      : [];
                    const parse = bankParse.find(
                      (p) => p.batchId === String(b.id),
                    );
                    // Models every always-refuse path the categorise route checks
                    // (tax year, parse read failure, unreconciled files) — see
                    // categorizeDisabledReason's own header for what's deliberately
                    // left out (no_money_out, which needs line-item data this page
                    // doesn't have).
                    const categorizeDisabledReasonForBatch =
                      categorizeDisabledReason(
                        parse,
                        (lead.tax_year as string | null | undefined) ?? null,
                      );
                    return (
                      <div
                        key={String(b.id)}
                        className="rounded-md border border-border p-3"
                      >
                        <dl className="grid grid-cols-2 gap-2">
                          <Field label="Account" value={fmt(b.account_label)} />
                          <Field
                            label="Uploaded"
                            value={fmtDate(b.uploaded_at)}
                          />
                          <Field label="From" value={fmt(b.period_start)} />
                          <Field label="To" value={fmt(b.period_end)} />
                        </dl>
                        {files.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {files.map((f, i) =>
                              f.path ? (
                                <FileLink
                                  key={f.path}
                                  bucket="bank-statements"
                                  path={f.path}
                                  name={f.name ?? `File ${i + 1}`}
                                />
                              ) : null,
                            )}
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-muted-foreground">
                            No files.
                          </p>
                        )}
                        {/* The parse trigger renders ONLY while the transport is enabled:
                        both routes 404 when AI_PARSE_ENABLED is unset, so a visible
                        control would assert a capability this environment lacks. */}
                        {AI_PARSE_ENABLED && parse ? (
                          <StatementParseRunner
                            batchId={parse.batchId}
                            files={parse.files}
                            readFailed={parse.readFailed}
                          />
                        ) : null}
                        {/* Same reasoning, separate gate: EXPENSE_CATEGORIZE_ENABLED and
                        EXPENSE_TAXONOMY_SIGNED_OFF are the route's OWN two 404 checks
                        (step 2), distinct from AI_PARSE_ENABLED — enabling parse must
                        never look like it also enabled this second, distinct
                        narrative disclosure. */}
                        {EXPENSE_CATEGORIZE_ENABLED &&
                        EXPENSE_TAXONOMY_SIGNED_OFF &&
                        parse ? (
                          <CategorizeButton
                            batchId={parse.batchId}
                            disabledReason={categorizeDisabledReasonForBatch}
                            alreadyCategorized={parse.alreadyCategorized}
                          />
                        ) : null}
                        {/* The way in to the line-by-line review. Deliberately NOT gated
                        on either AI flag: the page reads stored rows and sends
                        nothing anywhere, and a batch parsed while a flag was on must
                        stay readable after it is turned off. It handles its own
                        not-ready and unreadable states. */}
                        <Link
                          className="text-sm underline underline-offset-4"
                          href={`/admin/bank-statements/${b.id}`}
                        >
                          Review every transaction &rarr;
                        </Link>
                      </div>
                    );
                  })
                )}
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
                <div className="h-96">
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
                    }))}
                  />
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="activity" className="space-y-4">
            <Card>
              <CardHeader>
                <SectionTitle icon={NotebookPen} count={notes.length}>
                  Notes
                </SectionTitle>
              </CardHeader>
              <CardContent>
                <LeadNotes
                  leadId={String(lead.id)}
                  notes={notes}
                  maxLength={MAX_NOTE_LENGTH}
                />
              </CardContent>
            </Card>

            {/* Audit trail — staff actions on this lead. This is where "who opened this
            subbie's bank statement" and "who reassigned this to me" get answered; the
            owner change in particular appears in the audit trail. */}
            <Card>
              <CardHeader>
                <SectionTitle icon={ScrollText} count={auditTrail.length}>
                  Audit trail
                </SectionTitle>
              </CardHeader>
              <CardContent>
                {auditTrail.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No admin actions recorded.
                  </p>
                ) : (
                  <Timeline>
                    {auditTrail.map((a, index) => (
                      <TimelineItem key={a.id}>
                        <TimelineDot />
                        {index < auditTrail.length - 1 && <TimelineLine />}
                        <TimelineHeading className="flex flex-wrap items-center gap-2">
                          {actionLabel(a.action)}
                          {a.outcome !== "success" && (
                            <StatusBadge value={a.outcome} />
                          )}
                        </TimelineHeading>
                        <TimelineContent>
                          {fmt(a.actorName)} · {fmtDate(a.createdAt)}
                        </TimelineContent>
                      </TimelineItem>
                    ))}
                  </Timeline>
                )}
              </CardContent>
            </Card>

            {/* Events */}
            <Card>
              <CardHeader>
                <SectionTitle icon={Waypoints} count={events.length}>
                  Events
                </SectionTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {events.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No events.</p>
                ) : (
                  events.map((e) => (
                    <div
                      key={String(e.id)}
                      className="flex items-center justify-between gap-2 border-b border-border pb-1 text-sm last:border-0"
                    >
                      <span className="font-medium">{fmt(e.type)}</span>
                      <span className="text-xs text-muted-foreground">
                        {fmtDate(e.created_at)}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
