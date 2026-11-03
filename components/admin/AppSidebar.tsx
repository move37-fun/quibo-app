"use client";

/**
 * Admin sidebar (base-nova, collapses to icons). Header = brandmark + "Quibo".
 * Primary links + a collapsible "Records" group of the read-only tables, then
 * Users. The account menu lives in the top bar.
 */

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";
import { NavCountBadge } from "@/components/admin/NavCountBadge";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import {
  ADMIN_NAV_MAIN,
  ADMIN_NAV_RECORDS,
  ADMIN_NAV_SECONDARY,
  navIsActive,
  WHATSAPP_NAV_HREF,
} from "@/lib/admin/nav";
import { cn } from "@/lib/utils";

// Amber left-accent bar shown on the active item — the one brand cue in the nav.
const ACTIVE_ACCENT =
  "relative data-active:before:absolute data-active:before:inset-y-1.5 data-active:before:left-0 data-active:before:w-0.5 data-active:before:rounded-full data-active:before:bg-primary";

export function AppSidebar({
  awaitingReplyCount = 0,
}: {
  /**
   * Threads where the customer spoke last. Rendered on the WhatsApp item only. Resolved
   * in app/admin/layout.tsx because this is a client component.
   */
  awaitingReplyCount?: number;
}) {
  const pathname = usePathname();
  const recordsActive = ADMIN_NAV_RECORDS.items.some((i) =>
    navIsActive(pathname, i.href),
  );
  /**
   * Whether the Records group is expanded: the ROUTE decides, unless the user has
   * clicked the header since they last navigated.
   *
   * `React.useState(recordsActive)` — what this replaces — read `recordsActive` only on
   * FIRST MOUNT. Navigating client-side into a Records page flipped `recordsActive` to
   * true, so the header rendered as active, while the open state kept its stale `false`:
   * the sidebar said "you are in Records" and showed the group collapsed, with the
   * current page's link hidden. Nothing about the screen explained the contradiction.
   *
   * `null` means "no opinion — follow the route", which is why this is three-state
   * rather than a boolean. Clearing it on every navigation is what makes arriving at a
   * page in the group expand it even if the user collapsed the group a moment ago: a
   * click holds while they stay put, and the route wins the moment they move. Both
   * halves were asked for, and the reset is the only place they can be reconciled.
   */
  const [manualRecordsOpen, setManualRecordsOpen] = React.useState<
    boolean | null
  >(null);
  // Adjusted during render, not in an effect — React's documented pattern for resetting
  // state when a prop changes. An effect keyed on `pathname` does the same job, but its
  // body never READS pathname, so Biome's useExhaustiveDependencies calls the dependency
  // redundant and offers to remove it; taking that fix would run the reset once and
  // silently restore the stale-state bug. This form has no such trap, and re-renders
  // before paint rather than after.
  const [seenPathname, setSeenPathname] = React.useState(pathname);
  if (seenPathname !== pathname) {
    setSeenPathname(pathname);
    setManualRecordsOpen(null);
  }
  const recordsOpen = manualRecordsOpen ?? recordsActive;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip="Quibo"
              render={<Link href="/admin" />}
            >
              {/* Bare brandmark (matches the marketing site) — the SVG already
                  carries the amber→pink glyph, so no gradient chip behind it. */}
              {/* biome-ignore lint/performance/noImgElement: static local brand SVG; next/image adds no value for a tiny inline mark */}
              <img src="/brandmark.svg" alt="" className="size-7 shrink-0" />
              <span className="grid flex-1 leading-tight">
                <span className="text-base font-bold tracking-tight">
                  Quibo
                </span>
                <span className="text-xs text-muted-foreground">Admin</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {/* Platform — primary destinations + the Records submenu. */}
        <SidebarGroup>
          <SidebarGroupLabel>Platform</SidebarGroupLabel>
          <SidebarMenu>
            {ADMIN_NAV_MAIN.map((item) => {
              const isWhatsApp = item.href === WHATSAPP_NAV_HREF;
              // Built once and reused for both the badge's accessible label AND the
              // sidebar tooltip, so the two sentences can't diverge. Only WhatsApp gets
              // one — every other item keeps its bare label as the tooltip.
              const awaitingLabel =
                awaitingReplyCount === 1
                  ? "1 thread awaiting a reply"
                  : `${awaitingReplyCount} threads awaiting a reply`;
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    className={ACTIVE_ACCENT}
                    // Collapsed, the tooltip is the ONLY text for this item — a bare
                    // count on the icon means nothing without it. Only appended when
                    // there's actually something awaiting a reply; a zero-count badge
                    // doesn't render either (see NavCountBadge), so the tooltip matches.
                    tooltip={
                      isWhatsApp && awaitingReplyCount > 0
                        ? `${item.label}: ${awaitingLabel}`
                        : item.label
                    }
                    isActive={navIsActive(pathname, item.href)}
                    render={<Link href={item.href} />}
                  >
                    <item.icon />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                  {/* Sibling, not a child: the button is overflow-hidden and unpositioned,
                      so the pill anchors to this relative <li> and stays unclipped when the
                      sidebar collapses to icons. */}
                  {isWhatsApp ? (
                    <NavCountBadge
                      count={awaitingReplyCount}
                      label={awaitingLabel}
                    />
                  ) : null}
                </SidebarMenuItem>
              );
            })}

            {/* Records — expandable submenu. */}
            <SidebarMenuItem>
              <SidebarMenuButton
                className={ACTIVE_ACCENT}
                tooltip={ADMIN_NAV_RECORDS.label}
                isActive={recordsActive}
                // Records the user's OVERRIDE, negating what is currently shown — so a
                // first click always does the visible thing, whether the group was open
                // because of the route or because of an earlier click.
                onClick={() => setManualRecordsOpen(!recordsOpen)}
              >
                <ADMIN_NAV_RECORDS.icon />
                <span>{ADMIN_NAV_RECORDS.label}</span>
                <ChevronRight
                  className={cn(
                    "ml-auto transition-transform",
                    recordsOpen && "rotate-90",
                  )}
                />
              </SidebarMenuButton>
              {recordsOpen && (
                <SidebarMenuSub>
                  {ADMIN_NAV_RECORDS.items.map((sub) => (
                    <SidebarMenuSubItem key={sub.href}>
                      <SidebarMenuSubButton
                        isActive={navIsActive(pathname, sub.href)}
                        render={<Link href={sub.href} />}
                      >
                        <sub.icon />
                        <span>{sub.label}</span>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  ))}
                </SidebarMenuSub>
              )}
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        {/* Access — administrative destinations. */}
        <SidebarGroup>
          <SidebarGroupLabel>Access</SidebarGroupLabel>
          <SidebarMenu>
            {ADMIN_NAV_SECONDARY.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  className={ACTIVE_ACCENT}
                  tooltip={item.label}
                  isActive={navIsActive(pathname, item.href)}
                  render={<Link href={item.href} />}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarRail />
    </Sidebar>
  );
}
