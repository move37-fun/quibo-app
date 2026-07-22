/**
 * Admin shell. Gates every /admin/* route with requireAdmin(), wraps the subtree
 * in AdminThemeProvider (admin-only dark mode) + the base-nova sidebar shell.
 * Dark unless the dashboard is enabled.
 */

import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AdminThemeProvider } from "@/components/admin/AdminThemeProvider";
import { AppSidebar } from "@/components/admin/AppSidebar";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { ADMIN_DASHBOARD_ENABLED } from "@/config/admin";
import { requireAdmin } from "@/lib/admin/session";

// Admin views read live data per request — never statically cache.
export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (!ADMIN_DASHBOARD_ENABLED) notFound();
  const session = await requireAdmin();

  return (
    <AdminThemeProvider>
      <SidebarProvider>
        <AppSidebar userEmail={session.profile.email ?? session.userId} />
        <SidebarInset>
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
            <SidebarTrigger className="-ml-1" />
            <span className="text-sm font-medium text-muted-foreground">
              Admin
            </span>
          </header>
          <div className="min-w-0 flex-1 p-4 md:p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </AdminThemeProvider>
  );
}
