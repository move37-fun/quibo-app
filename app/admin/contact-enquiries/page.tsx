import { AdminTablePage } from "@/components/admin/AdminTablePage";

export const dynamic = "force-dynamic";

export default function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  return (
    <AdminTablePage
      viewKey="contact_enquiries"
      basePath="/admin/contact-enquiries"
      searchParams={searchParams}
    />
  );
}
