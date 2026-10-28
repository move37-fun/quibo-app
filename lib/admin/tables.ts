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
  type LucideIcon,
  Mail,
  ScrollText,
  Users,
} from "lucide-react";
import type { ProfileLabelSpec } from "@/lib/admin/display-name";

export type ColumnKind =
  | "text"
  | "trade"
  | "date"
  | "datetime"
  | "bool"
  | "money-pence"
  | "number"
  | "id"
  | "token"
  | "lead-ref"
  | "status"
  | "contact-attachments"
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
      "id, created_at, name, email, mobile, product, source, campaign, consent, consent_method, assigned_to",
    rowHrefBase: "/admin/leads",
    profileLabels: { column: "assigned_to", as: "assigned_to_label" },
    columns: [
      { key: "created_at", label: "Captured", kind: "datetime" },
      { key: "name", label: "Name" },
      { key: "journey_stage", label: "Journey stage" },
      { key: "assigned_to_label", label: "Owner" },
      { key: "email", label: "Email" },
      { key: "mobile", label: "Mobile" },
      { key: "product", label: "Trade", kind: "trade" },
      // Which paid cohort a lead came from. `source` is fetched but not shown: for an
      // import it is just the channel, and for a web capture it restates the trade.
      { key: "campaign", label: "Campaign" },
      { key: "consent", label: "Consent", kind: "bool" },
      // The boolean alone can't be defended — this says where it came from.
      { key: "consent_method", label: "Consent via" },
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
      { key: "product", label: "Trade", kind: "trade" },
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
  contact_enquiries: {
    title: "Contact enquiries",
    table: "contact_enquiries",
    description:
      "Contact and support messages, with their page and entry point.",
    icon: Mail,
    orderBy: "created_at",
    select:
      "id, created_at, name, email, phone, trade, source_page, entry_point, message, consent",
    columns: [
      { key: "created_at", label: "Received", kind: "datetime" },
      { key: "name", label: "Name" },
      { key: "email", label: "Email" },
      { key: "phone", label: "Phone" },
      { key: "trade", label: "Trade", kind: "trade" },
      { key: "source_page", label: "Page" },
      { key: "entry_point", label: "Entry point" },
      { key: "message", label: "Message" },
      { key: "attachments", label: "Documents", kind: "contact-attachments" },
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
