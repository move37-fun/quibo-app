/**
 * Admin shell. Gates every /admin/* route with requireAdmin(), wraps the subtree
 * in AdminThemeProvider (admin-only dark mode) + the base-nova sidebar shell.
 * Dark unless the dashboard is enabled.
 */

import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AdminAccountMenu } from "@/components/admin/AdminAccountMenu";
import { AdminBreadcrumb } from "@/components/admin/AdminBreadcrumb";
import { AdminModeToggle } from "@/components/admin/AdminModeToggle";
import { AdminThemeProvider } from "@/components/admin/AdminThemeProvider";
import { AppSidebar } from "@/components/admin/AppSidebar";
import { CommandPalette } from "@/components/admin/CommandPalette";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { ADMIN_DASHBOARD_ENABLED } from "@/config/admin";
import { awaitingReplyCount } from "@/lib/admin/action-queue";
import { displayNameFor } from "@/lib/admin/display-name";
import { requireAdmin } from "@/lib/admin/session";
import { newestMessages } from "@/lib/whatsapp/conversations";

// Admin views read live data per request — never statically cache.
export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (!ADMIN_DASHBOARD_ENABLED) notFound();
  const session = await requireAdmin();
  // Resolved here, not in AppSidebar (a client component). `now` is read in this server
  // function and passed in, so nothing downstream reads the clock during render.
  const waiting = awaitingReplyCount(await newestMessages(), Date.now());

  return (
    <AdminThemeProvider>
      <SidebarProvider>
        <AppSidebar awaitingReplyCount={waiting} />
        {/* `min-w-0`: SidebarInset is a flex child of SidebarProvider's row, and a flex
            item defaults to `min-width: auto` — it refuses to shrink below its content.
            A wide table (the leads view) therefore stretched the whole <main> past the
            viewport, so the PAGE scrolled horizontally and this sticky header slid over
            the sidebar. With this, the main body stays at the available width and the
            table's own `overflow-x-auto` wrapper does the scrolling, as intended. The
            `min-w-0` on the content div below is one level too deep to prevent it. */}
        <SidebarInset className="min-w-0">
          <header className="sticky top-0 z-50 px-4 before:absolute before:inset-0 before:rounded-t-xl before:mask-[linear-gradient(var(--card),var(--card)_18%,transparent_100%)] before:backdrop-blur-md sm:px-6">
            <div className="relative z-51 mx-auto mt-3 flex w-full items-center justify-between rounded-xl border bg-card px-6 py-2 text-foreground">
              <div className="flex min-w-0 items-center gap-1.5 sm:gap-4">
                <SidebarTrigger className="-ml-1 [&_svg]:size-5!" />
                <Separator
                  orientation="vertical"
                  className="hidden h-4! self-center! sm:block"
                />
                <CommandPalette />
              </div>
              <div className="flex items-center gap-1.5">
                <AdminModeToggle />
                <AdminAccountMenu
                  userName={displayNameFor(session.profile)}
                  userEmail={session.profile.email ?? session.userId}
                  userAvatarUrl={session.profile.avatar_url}
                  userRole={session.profile.role}
                />
              </div>
            </div>
          </header>
          <div className="min-w-0 flex-1 space-y-4 px-4 py-6 sm:px-6">
            <AdminBreadcrumb />
            {children}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </AdminThemeProvider>
  );
}
