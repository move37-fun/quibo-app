/**
 * Admin sidebar navigation — the single list that drives both the sidebar and the
 * set of table routes. Add an entry here and (with a matching page) it appears in
 * the nav. `table` is the Supabase table the list page reads (see lib/admin/data.ts).
 */

export interface AdminNavItem {
  label: string;
  href: string;
  /** Supabase table backing this view, if it's a data table (omitted for Overview/Admins). */
  table?: string;
}

export const ADMIN_NAV: readonly AdminNavItem[] = [
  { label: "Overview", href: "/admin" },
  { label: "Leads", href: "/admin/leads", table: "leads" },
  { label: "CIS documents", href: "/admin/cis-documents", table: "cis_documents" },
  {
    label: "Bank statements",
    href: "/admin/bank-statements",
    table: "bank_statement_uploads",
  },
  { label: "Payments", href: "/admin/payments", table: "payments" },
  {
    label: "Declarations",
    href: "/admin/return-declarations",
    table: "return_declarations",
  },
  {
    label: "Contact enquiries",
    href: "/admin/contact-enquiries",
    table: "contact_enquiries",
  },
  { label: "Admins", href: "/admin/admins" },
] as const;
