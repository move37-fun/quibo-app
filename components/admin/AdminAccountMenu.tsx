"use client";

import { Check, Laptop, LogOut, Moon, Sun } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import {
  type ThemePref,
  useAdminTheme,
} from "@/components/admin/AdminThemeProvider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { AppRole } from "@/config/admin";
import { ADMIN_NAV_ACCOUNT } from "@/lib/admin/nav";

/**
 * Avatar chip: the person's image when they've set one, else their initial.
 *
 * `unoptimized` is load-bearing, not a perf shrug. next/image's default loader
 * validates the hostname against `images.remotePatterns`, and an avatar URL is
 * arbitrary — wildcarding that config would turn the Worker's /_next/image endpoint
 * into an open image proxy. `unoptimized` skips the loader path entirely, so the
 * browser fetches the URL directly and nothing is proxied. (A plain <img> is not an
 * option here: Biome's performance/noImgElement rejects it.)
 */
function AccountAvatar({
  avatarUrl,
  initial,
  name,
}: {
  avatarUrl?: string | null;
  initial: string;
  name: string;
}) {
  if (avatarUrl) {
    return (
      <Image
        src={avatarUrl}
        alt={name}
        width={32}
        height={32}
        unoptimized
        className="size-8 shrink-0 rounded-full object-cover"
      />
    );
  }
  return (
    <span className="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold">
      {initial}
    </span>
  );
}

const THEME_OPTIONS: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Laptop },
];

export function AdminAccountMenu({
  userName,
  userEmail,
  userAvatarUrl,
  userRole,
}: {
  userName: string;
  userEmail: string;
  userAvatarUrl?: string | null;
  userRole?: AppRole;
}) {
  const { theme, setTheme } = useAdminTheme();
  const initial = userName.trim().charAt(0).toUpperCase() || "?";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full hover:bg-transparent"
            aria-label="Account menu"
          />
        }
      >
        <AccountAvatar
          avatarUrl={userAvatarUrl}
          initial={initial}
          name={userName}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" className="w-60">
        {/* Base UI: GroupLabel must live inside a Group. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center gap-3 px-2 py-2.5 font-normal">
            <AccountAvatar
              avatarUrl={userAvatarUrl}
              initial={initial}
              name={userName}
            />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{userName}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {userEmail}
              </span>
              {userRole ? (
                <span className="block text-xs capitalize text-muted-foreground">
                  {userRole}
                </span>
              ) : null}
            </span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {/* Account-scoped destinations (ADMIN_NAV_ACCOUNT) live here rather than in
            the nav body — editing your own profile isn't a section of the dashboard. */}
        <DropdownMenuGroup>
          {ADMIN_NAV_ACCOUNT.map((item) => (
            <DropdownMenuItem
              key={item.href}
              render={<Link href={item.href} />}
            >
              <item.icon />
              {item.label}
            </DropdownMenuItem>
          ))}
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
            nativeButton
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
