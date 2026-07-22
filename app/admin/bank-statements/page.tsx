import { AdminTablePage } from "@/components/admin/AdminTablePage";

export const dynamic = "force-dynamic";

export default function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  return (
    <AdminTablePage
      viewKey="bank_statement_uploads"
      basePath="/admin/bank-statements"
      searchParams={searchParams}
    />
  );
}
