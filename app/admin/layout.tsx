/**
 * Admin shell. Gates every /admin/* route with requireAdmin() (redirects to
 * /login or /dashboard as appropriate) and renders the sidebar + content column.
 * Dark unless the dashboard is enabled.
 */

import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { ADMIN_DASHBOARD_ENABLED } from "@/config/admin";
import { requireAdmin } from "@/lib/admin/session";
import { AdminSidebar } from "@/components/admin/AdminSidebar";

// Admin views read live data per request — never statically cache.
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  if (!ADMIN_DASHBOARD_ENABLED) notFound();
  const session = await requireAdmin();

  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <aside className="hidden w-60 shrink-0 border-r border-border bg-card md:block">
        <div className="border-b border-border px-4 py-4">
          <p className="text-sm font-semibold">Quibo admin</p>
          <p className="truncate text-xs text-muted-foreground">
            {session.profile.email ?? session.userId}
          </p>
        </div>
        <AdminSidebar />
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
