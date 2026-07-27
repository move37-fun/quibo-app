import { AdminTablePage } from "@/components/admin/AdminTablePage";

export const dynamic = "force-dynamic";

export default function Page() {
  return <AdminTablePage viewKey="admin_audit_log" />;
}
