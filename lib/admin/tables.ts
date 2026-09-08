/**
 * Per-table view config for the read-only admin lists.
 *
 * Each entry names the ordering column (NB: bank_statement_uploads has no
 * created_at — it orders by uploaded_at), the explicit column projection to fetch
 * (deliberately never "*", so the cis_documents bytea PII columns are never
 * selected), and the columns to render. `id`/`lead_id` are always projected so
 * rows can link to the lead-detail view even when not displayed.
 */

import {
  CreditCard,
  FileCheck2,
  FileText,
  Import,
  Landmark,
  type LucideIcon,
  Mail,
  ScrollText,
  Users,
} from "lucide-react";
import type { ProfileLabelSpec } from "@/lib/admin/display-name";

export type ColumnKind =
  | "text"
  | "date"
  | "datetime"
  | "bool"
  | "money-pence"
  | "number"
  | "id"
  | "token"
  | "lead-ref"
  | "status"
  /**
   * A Postgres array column, rendered as a comma-separated list.
   *
   * Without this a `text[]` falls to the default text branch and renders via
   * String(), which prints a JS array's own comma-joined form for simple values
   * but `[object Object]` for anything else — and gives the CSV export a cell
   * that re-parses as several columns. One kind covers both surfaces.
   */
  | "list";

export interface ViewColumn {
  key: string;
  label: string;
  kind?: ColumnKind; // default "text"
}

export interface TableView {
  title: string;
  table: string;
  /** One-line description shown under the title in the page header. */
  description?: string;
  /** Icon for the page header (lucide). */
  icon?: LucideIcon;
  /** Ordering column — must exist on the table. */
  orderBy: string;
  /** Explicit PostgREST select (never "*"). */
  select: string;
  columns: ViewColumn[];
  /** If set, each row links to `${rowHrefBase}/${row.id}`. */
  rowHrefBase?: string;
  /**
   * Resolve a profile-FK column to a human label under a synthetic row key, so an
   * owner column shows a name instead of a uuid. AdminTablePage does the lookup
   * once per page load (profiles is a handful of rows); the label lands as a plain
   * string, which is what the client table needs to sort/filter/search it.
   *
   * `column` (and `fallback`, when set) MUST appear in `select` — otherwise every
   * label silently resolves to "—". Pinned by lib/admin/tables.test.ts.
   */
  profileLabels?: ProfileLabelSpec;
}

export const TABLE_VIEWS: Record<string, TableView> = {
  leads: {
    title: "Leads",
    table: "leads",
    description:
      "Everyone who completed a calculation and left contact details.",
    icon: Users,
    orderBy: "created_at",
    select:
      "id, created_at, name, email, mobile, product, source, campaign, cis_status, income_band, consent, consent_method, status, assigned_to",
    rowHrefBase: "/admin/leads",
    profileLabels: { column: "assigned_to", as: "assigned_to_label" },
    columns: [
      { key: "created_at", label: "Captured", kind: "datetime" },
      { key: "name", label: "Name" },
      // Workflow columns sit up front — this is the work queue, not an archive.
      { key: "status", label: "Status", kind: "status" },
      { key: "assigned_to_label", label: "Owner" },
      { key: "email", label: "Email" },
      { key: "mobile", label: "Mobile" },
      { key: "product", label: "Trade" },
      // Which paid cohort a lead came from. `source` is fetched but not shown: for an
      // import it is just the channel, and for a web capture it restates the trade.
      { key: "campaign", label: "Campaign" },
      { key: "cis_status", label: "CIS?" },
      { key: "income_band", label: "Income band" },
      { key: "consent", label: "Consent", kind: "bool" },
      // The boolean alone can't be defended — this says where it came from.
      { key: "consent_method", label: "Consent via" },
    ],
  },
  lead_import_batches: {
    title: "Lead imports",
    table: "lead_import_batches",
    description:
      "Imported cohorts and the consent provenance recorded for each: which form, what wording, which export file, and who ran it.",
    icon: Import,
    orderBy: "imported_at",
    // No consent_statement: the verbatim wording can run long and belongs on the lead
    // detail's Consent card, not squeezed into a table cell.
    select:
      "id, imported_at, cohort, platform, form_name, consent_statement_source, row_count, imported_by, export_filename",
    columns: [
      { key: "imported_at", label: "Imported", kind: "datetime" },
      { key: "cohort", label: "Cohort" },
      { key: "platform", label: "Platform" },
      { key: "form_name", label: "Form" },
      { key: "consent_statement_source", label: "Wording from" },
      { key: "row_count", label: "Leads", kind: "number" },
      { key: "imported_by", label: "Imported by" },
      { key: "export_filename", label: "Export" },
    ],
  },
  cis_documents: {
    title: "CIS documents",
    table: "cis_documents",
    // Two markers, not one: `submitted_at` is the identity-bearing tokenised
    // submission (UTR/NI, claims the token); `statements_received_at` is the
    // files-only in-flow calculator upload, which never claims the token. A
    // row can carry either, both, or neither — checking only `submitted_at`
    // wrongly reports "outstanding" for a subbie who has already sent files
    // through the calculator.
    description:
      "Tokenised and in-flow CIS document uploads. Submitted means the identity-bearing submission was claimed; statements received means files-only statements arrived through the calculator. A row with neither is still outstanding.",
    icon: FileText,
    orderBy: "created_at",
    // No utr_encrypted / ni_encrypted — PII bytea is never projected into the app.
    // `revoked_at` IS projected: a revoked link and a lapsed one look identical to
    // the customer by design, and staff are the only people who can tell them apart.
    select:
      "id, created_at, lead_id, upload_token, token_expires_at, submitted_at, statements_received_at, consent_at, revoked_at",
    columns: [
      { key: "created_at", label: "Created", kind: "datetime" },
      { key: "lead_id", label: "Lead", kind: "lead-ref" },
      { key: "upload_token", label: "Token", kind: "token" },
      { key: "token_expires_at", label: "Expires", kind: "datetime" },
      { key: "submitted_at", label: "Submitted", kind: "datetime" },
      // Shown alongside Submitted, never instead of it — an operator has to be able
      // to tell a files-only upload (this column) from a full identity-bearing
      // submission at a glance.
      {
        key: "statements_received_at",
        label: "Statements in",
        kind: "datetime",
      },
      // Selected but never rendered until now. It is the consent evidence for a
      // document upload, so "was there consent, and when" should be answerable
      // from the list rather than only from the row.
      { key: "consent_at", label: "Consented", kind: "datetime" },
      { key: "revoked_at", label: "Revoked", kind: "datetime" },
    ],
  },
  bank_statement_uploads: {
    title: "Bank statements",
    table: "bank_statement_uploads",
    description:
      "Bank-statement batches. Open one to see every transaction and how it was categorised.",
    icon: Landmark,
    orderBy: "uploaded_at",
    // `consent` was already selected and never rendered — a column that costs a
    // round trip and answers nothing. It is now shown: whether a subbie agreed to
    // us storing these is the first thing to check when one disputes it.
    select:
      "id, uploaded_at, lead_id, account_label, period_start, period_end, file_count, consent",
    // Each row opens the statement review. That page is the only place in the app
    // showing what a statement was parsed as, and before this it was reachable by
    // typing a UUID into the address bar.
    rowHrefBase: "/admin/bank-statements",
    columns: [
      { key: "uploaded_at", label: "Uploaded", kind: "datetime" },
      { key: "lead_id", label: "Lead", kind: "lead-ref" },
      { key: "account_label", label: "Account" },
      { key: "period_start", label: "From", kind: "date" },
      { key: "period_end", label: "To", kind: "date" },
      { key: "file_count", label: "Files", kind: "number" },
      { key: "consent", label: "Consent", kind: "bool" },
    ],
  },
  payments: {
    title: "Payments",
    table: "payments",
    description: "Stripe filing-fee mandates and charges (test mode).",
    icon: CreditCard,
    orderBy: "created_at",
    select:
      "id, created_at, lead_id, cohort, status, amount_pence, currency, stripe_payment_intent_id, last_error",
    columns: [
      { key: "created_at", label: "Created", kind: "datetime" },
      { key: "lead_id", label: "Lead", kind: "lead-ref" },
      { key: "cohort", label: "Cohort" },
      { key: "status", label: "Status", kind: "status" },
      { key: "amount_pence", label: "Amount", kind: "money-pence" },
      { key: "stripe_payment_intent_id", label: "PaymentIntent", kind: "id" },
      { key: "last_error", label: "Error" },
    ],
  },
  return_declarations: {
    title: "Declarations",
    table: "return_declarations",
    description: "Self-assessment declarations captured before filing.",
    icon: FileCheck2,
    orderBy: "created_at",
    select:
      "id, created_at, declared_at, lead_id, product, declaration_version, confirm_accurate, confirm_personally_responsible, confirm_checked_income_expenses, confirm_nothing_omitted",
    columns: [
      { key: "declared_at", label: "Declared", kind: "datetime" },
      { key: "lead_id", label: "Lead", kind: "lead-ref" },
      { key: "product", label: "Trade" },
      { key: "declaration_version", label: "Version" },
      { key: "confirm_accurate", label: "Accurate", kind: "bool" },
      {
        key: "confirm_personally_responsible",
        label: "Responsible",
        kind: "bool",
      },
      {
        key: "confirm_checked_income_expenses",
        label: "Checked",
        kind: "bool",
      },
      { key: "confirm_nothing_omitted", label: "Complete", kind: "bool" },
    ],
  },
  tr2_refusals: {
    title: "Blocked returns",
    table: "tr2_refusals",
    // ⚠️ THE COUNT IS NO LONGER A BUILD SIGNAL FOR MOST OF THESE KEYS, and the description says
    // so because the obvious reading of a big number is now wrong. Aaron decided the segments
    // on 2026-08-18, independently of volume: "Flat no for; 3,5,6,7 and 8" — partnership,
    // foreign, trusts, capital gains and residence are a permanent no. "1 and 4 we will have to
    // build when someone says they have this" — employment and UK property are build-on-demand.
    // "9 this very much depends on what is said, maybe flat no to keep scalable" — additional
    // information is undecided, leaning no.
    //
    // So a large trust-income count means "say no confidently", not "build it". Recording every
    // key is still right: the anonymous-refusal and keys-not-labels reasoning in
    // lib/filing/refusal-store.ts is unaffected, and a decided no still wants its volume known.
    description:
      "Returns we couldn't prepare, and which TR2 answer stopped them. Aaron has ruled partnership, foreign, trusts, capital gains and residence a permanent no — a high count there means say no confidently, not build it. Employment and UK property are build-on-demand.",
    icon: FileCheck2,
    orderBy: "refused_at",
    select: "id, refused_at, lead_id, tax_year, blocked_keys",
    columns: [
      { key: "refused_at", label: "Refused", kind: "datetime" },
      { key: "lead_id", label: "Lead", kind: "lead-ref" },
      { key: "tax_year", label: "Tax year" },
      { key: "blocked_keys", label: "Blocked by", kind: "list" },
    ],
  },
  contact_enquiries: {
    title: "Contact enquiries",
    table: "contact_enquiries",
    description: "Messages from the marketing-site contact form.",
    icon: Mail,
    orderBy: "created_at",
    select: "id, created_at, name, email, phone, trade, message, consent",
    columns: [
      { key: "created_at", label: "Received", kind: "datetime" },
      { key: "name", label: "Name" },
      { key: "email", label: "Email" },
      { key: "phone", label: "Phone" },
      { key: "trade", label: "Trade" },
      { key: "message", label: "Message" },
      { key: "consent", label: "Consent", kind: "bool" },
    ],
  },
  admin_audit_log: {
    title: "Audit log",
    table: "admin_audit_log",
    description:
      "Who did what: file opens, message sends, invites, role and lead changes, sign in/out.",
    icon: ScrollText,
    orderBy: "created_at",
    // Actor resolves through the same precedence chain as every other staff surface
    // (display_name → email local-part → short id), with actor_email as the FALLBACK
    // rather than the value — the ordering that makes this safe. A plain FK lookup
    // would render "—" for a since-deleted admin and quietly drop attribution the
    // denormalised email still holds; see ProfileLabelSpec.fallback.
    //
    // Both columns stay. display_name is self-serve and NOT unique, so two admins can
    // choose the same one; on an audit trail specifically, the email is the ground
    // truth that keeps "who did this" unambiguous, and it is how /admin/admins
    // identifies people. actor_id is projected only to resolve the label — never shown.
    //
    // `metadata` is deliberately NOT projected or displayed. DataTableClient's global
    // filter stringifies the RAW cell value, so a jsonb column would render
    // "[object Object]", match the search term "object" on every single row, and sort
    // meaninglessly. Metadata is for SQL; the columns below are the readable view.
    select:
      "id, created_at, actor_id, actor_email, action, outcome, subject_type, subject_id, lead_id",
    profileLabels: {
      column: "actor_id",
      as: "actor_label",
      fallback: "actor_email",
    },
    columns: [
      { key: "created_at", label: "When", kind: "datetime" },
      { key: "actor_label", label: "Actor" },
      { key: "actor_email", label: "Actor email" },
      { key: "action", label: "Action" },
      { key: "outcome", label: "Outcome", kind: "status" },
      { key: "subject_type", label: "Subject" },
      { key: "subject_id", label: "Subject id", kind: "id" },
      { key: "lead_id", label: "Lead", kind: "lead-ref" },
    ],
  },
};
