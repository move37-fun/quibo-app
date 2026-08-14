/**
 * Admin shell. Gates every /admin/* route with requireAdmin(), wraps the subtree
 * in AdminThemeProvider (admin-only dark mode) + the base-nova sidebar shell.
 * Dark unless the dashboard is enabled.
 */

import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AdminBreadcrumb } from "@/components/admin/AdminBreadcrumb";
import { AdminThemeProvider } from "@/components/admin/AdminThemeProvider";
import { AppSidebar } from "@/components/admin/AppSidebar";
import { CommandPalette } from "@/components/admin/CommandPalette";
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
        <AppSidebar
          // Name and email are both passed: the footer shows the resolved name,
          // the dropdown keeps the email so the account stays verifiable.
          userName={displayNameFor(session.profile)}
          userEmail={session.profile.email ?? session.userId}
          userAvatarUrl={session.profile.avatar_url}
          userRole={session.profile.role}
          awaitingReplyCount={waiting}
        />
        {/* `min-w-0`: SidebarInset is a flex child of SidebarProvider's row, and a flex
            item defaults to `min-width: auto` — it refuses to shrink below its content.
            A wide table (the leads view) therefore stretched the whole <main> past the
            viewport, so the PAGE scrolled horizontally and this sticky header slid over
            the sidebar. With this, the main body stays at the available width and the
            table's own `overflow-x-auto` wrapper does the scrolling, as intended. The
            `min-w-0` on the content div below is one level too deep to prevent it. */}
        <SidebarInset className="min-w-0">
          {/* Sticky top bar: sidebar toggle + breadcrumb trail (replaces the
              static "Admin" label) + the ⌘K palette trigger, right-aligned. */}
          <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <SidebarTrigger className="-ml-1" />
            <AdminBreadcrumb />
            {/* Client island: owns both the trigger button and the dialog, so the
                shortcut works on every admin page without per-page wiring. */}
            <CommandPalette />
          </header>
          <div className="min-w-0 flex-1 p-4 md:p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </AdminThemeProvider>
  );
}
