/**
 * Lead detail — a lead joined to its CIS documents, bank-statement batches,
 * payments, declarations, WhatsApp/SMS thread, and analytics events. Read-only.
 *
 * PII: CIS UTR/NI are shown only as "Provided / Not provided" badges (see
 * lib/admin/lead-detail.ts). Files open via short-lived signed URLs (FileLink).
 */

import Link from "next/link";
import { notFound } from "next/navigation";
import { ChatThread } from "@/components/admin/ChatThread";
import { FileLink } from "@/components/admin/FileLink";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { type BankFile, getLeadDetail } from "@/lib/admin/lead-detail";

export const dynamic = "force-dynamic";

const dtFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function fmt(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function fmtDate(value: unknown): string {
  if (!value) return "—";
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

export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const detail = await getLeadDetail(id);
  if (!detail) notFound();

  const {
    lead,
    cisDocuments,
    bankStatements,
    payments,
    declarations,
    messages,
    events,
    waContact,
    waWindowOpen,
  } = detail;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Link
            href="/admin/leads"
            className="text-sm text-muted-foreground underline underline-offset-2"
          >
            ← Leads
          </Link>
          <h1 className="mt-1 text-xl font-semibold">
            {fmt(lead.name)}{" "}
            <span className="font-mono text-sm text-muted-foreground">
              {String(lead.id)}
            </span>
          </h1>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Contact & capture */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Contact & capture</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-4">
              <Field label="Email" value={fmt(lead.email)} />
              <Field label="Mobile" value={fmt(lead.mobile)} />
              <Field label="Trade" value={fmt(lead.product)} />
              <Field label="Source" value={fmt(lead.source)} />
              <Field
                label="Self-described trade"
                value={fmt(lead.self_described_trade)}
              />
              <Field label="Tax year" value={fmt(lead.tax_year)} />
              <Field label="CIS status" value={fmt(lead.cis_status)} />
              <Field label="Income band" value={fmt(lead.income_band)} />
              <Field label="Already filed" value={fmt(lead.already_filed)} />
              <Field label="Ref" value={fmt(lead.ref)} />
              <Field label="Consent" value={<YesNo value={lead.consent} />} />
              <Field label="Consent at" value={fmtDate(lead.consent_at)} />
              <Field label="Captured" value={fmtDate(lead.created_at)} />
              <Field label="Session" value={fmt(lead.session_id)} />
            </dl>
          </CardContent>
        </Card>

        {/* Payments */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Payments{" "}
              <span className="text-muted-foreground">({payments.length})</span>
            </CardTitle>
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
                      value={<Badge>{fmt(p.status)}</Badge>}
                    />
                    <Field
                      label="Amount"
                      value={
                        p.amount_pence != null
                          ? `£${(Number(p.amount_pence) / 100).toFixed(2)}`
                          : "—"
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

        {/* CIS documents */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              CIS documents{" "}
              <span className="text-muted-foreground">
                ({cisDocuments.length})
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {cisDocuments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No CIS documents.</p>
            ) : (
              cisDocuments.map((d) => (
                <div key={d.id} className="rounded-md border border-border p-3">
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
                        <Badge variant={d.niProvided ? "default" : "secondary"}>
                          {d.niProvided ? "Provided" : "Not provided"}
                        </Badge>
                      }
                    />
                    <Field label="Submitted" value={fmtDate(d.submittedAt)} />
                    <Field label="Expires" value={fmtDate(d.tokenExpiresAt)} />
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
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Bank statements */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Bank statements{" "}
              <span className="text-muted-foreground">
                ({bankStatements.length})
              </span>
            </CardTitle>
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
                return (
                  <div
                    key={String(b.id)}
                    className="rounded-md border border-border p-3"
                  >
                    <dl className="grid grid-cols-2 gap-2">
                      <Field label="Account" value={fmt(b.account_label)} />
                      <Field label="Uploaded" value={fmtDate(b.uploaded_at)} />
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
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Declarations */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Declarations{" "}
              <span className="text-muted-foreground">
                ({declarations.length})
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {declarations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No declarations.</p>
            ) : (
              declarations.map((d) => (
                <div
                  key={String(d.id)}
                  className="rounded-md border border-border p-3"
                >
                  <dl className="grid grid-cols-2 gap-2">
                    <Field label="Declared" value={fmtDate(d.declared_at)} />
                    <Field label="Version" value={fmt(d.declaration_version)} />
                    <Field
                      label="Accurate"
                      value={<YesNo value={d.confirm_accurate} />}
                    />
                    <Field
                      label="Responsible"
                      value={<YesNo value={d.confirm_personally_responsible} />}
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

        {/* Conversation */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">
              WhatsApp / SMS{" "}
              <span className="text-muted-foreground">({messages.length})</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-96">
              <ChatThread
                contact={waContact}
                leadId={String(lead.id)}
                windowOpen={waWindowOpen}
                canReply={Boolean(waContact)}
                initialMessages={messages.map((m) => ({
                  id: String(m.id),
                  direction: m.direction as "inbound" | "outbound",
                  channel: (m.channel as string) ?? null,
                  body: (m.body as string) ?? null,
                  status: (m.status as string) ?? null,
                  sent_at: (m.sent_at as string) ?? null,
                }))}
              />
            </div>
          </CardContent>
        </Card>

        {/* Events */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">
              Events{" "}
              <span className="text-muted-foreground">({events.length})</span>
            </CardTitle>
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
      </div>
    </div>
  );
}
