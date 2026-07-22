"use client";

/**
 * Admin sidebar (base-nova, collapses to icons). Header = brandmark + "Quibo".
 * Primary links + a collapsible "Records" group of the read-only tables, then
 * Admins. Footer = account menu (current user → theme switch + log out).
 */

import {
  Check,
  ChevronRight,
  EllipsisVertical,
  Laptop,
  LogOut,
  Moon,
  Sun,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";
import {
  type ThemePref,
  useAdminTheme,
} from "@/components/admin/AdminThemeProvider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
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
} from "@/lib/admin/nav";
import { cn } from "@/lib/utils";

export function AppSidebar({ userEmail }: { userEmail: string }) {
  const pathname = usePathname();
  const recordsActive = ADMIN_NAV_RECORDS.items.some((i) =>
    navIsActive(pathname, i.href),
  );
  const [recordsOpen, setRecordsOpen] = React.useState(recordsActive);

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
              {/* biome-ignore lint/performance/noImgElement: static local brand SVG; next/image adds no value for a tiny inline mark */}
              <img src="/brandmark.svg" alt="" className="size-7 shrink-0" />
              <span className="text-base font-bold tracking-tight">Quibo</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {ADMIN_NAV_MAIN.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  tooltip={item.label}
                  isActive={navIsActive(pathname, item.href)}
                  render={<Link href={item.href} />}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}

            {/* Records — expandable submenu. */}
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={ADMIN_NAV_RECORDS.label}
                isActive={recordsActive}
                onClick={() => setRecordsOpen((o) => !o)}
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

            {ADMIN_NAV_SECONDARY.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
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

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <AccountMenu userEmail={userEmail} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

const THEME_OPTIONS: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Laptop },
];

function AccountMenu({ userEmail }: { userEmail: string }) {
  const { theme, setTheme } = useAdminTheme();
  const initial = userEmail.trim().charAt(0).toUpperCase() || "?";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
        <span className="bg-sidebar-primary text-sidebar-primary-foreground flex size-7 shrink-0 items-center justify-center rounded-lg text-sm font-bold">
          {initial}
        </span>
        <span className="truncate text-sm">{userEmail}</span>
        <EllipsisVertical className="ml-auto" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="w-56">
        {/* Base UI: GroupLabel must live inside a Group. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate font-normal text-muted-foreground">
            {userEmail}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            Theme
          </DropdownMenuLabel>
          {THEME_OPTIONS.map((opt) => (
            <DropdownMenuItem
              key={opt.value}
              onClick={() => setTheme(opt.value)}
              closeOnClick={false}
            >
              <opt.icon />
              {opt.label}
              {theme === opt.value ? (
                <Check className="ml-auto size-4" />
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {/* Log out clears the Supabase session server-side, then redirects to /login. */}
        <form action="/auth/signout" method="post">
          <DropdownMenuItem
            variant="destructive"
            render={<button type="submit" className="w-full" />}
          >
            <LogOut />
            Log out
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
