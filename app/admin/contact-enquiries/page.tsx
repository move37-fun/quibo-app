import { AdminTablePage } from "@/components/admin/AdminTablePage";

export const dynamic = "force-dynamic";

/**
 * `?q=` pre-fills the table's search box. Enquiries have no per-row detail page, so this
 * is where a command-palette result lands — the term it matched on, applied to the table.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  return <AdminTablePage viewKey="contact_enquiries" search={q} />;
}
