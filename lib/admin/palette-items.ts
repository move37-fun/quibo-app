/**
 * The command palette's static entries: every admin destination, plus the handful of
 * actions that aren't navigation. Pure — no React, no I/O — so the flattening and the
 * match rule are unit-testable.
 *
 * Destinations are DERIVED from lib/admin/nav.ts rather than listed again. A second
 * hand-kept list would drift the first time someone adds a nav link and forgets the
 * palette, and the failure mode is silent (a page you can reach by clicking but not by
 * typing). The three palette groups collapse the sidebar's four: "Go to" covers the
 * primary links and Admins, "Records" is the submenu, "Account" is the footer menu.
 */

import { LogOut, type LucideIcon, SunMoon } from "lucide-react";
import {
  ADMIN_NAV_ACCOUNT,
  ADMIN_NAV_MAIN,
  ADMIN_NAV_RECORDS,
  ADMIN_NAV_SECONDARY,
} from "@/lib/admin/nav";

export type PaletteGroup = "Go to" | "Records" | "Account";

export interface PaletteDestination {
  label: string;
  href: string;
  icon: LucideIcon;
  group: PaletteGroup;
  /** Extra words that should find this entry (see NAV_KEYWORDS). */
  keywords: string[];
}

/**
 * Synonyms for destinations whose label isn't what you'd type. Keyed by href, and a
 * missing entry is harmless — the label is always matched, so this only ever adds ways
 * to find a page. Deliberately sparse: guessing at synonyms nobody types is noise.
 */
const NAV_KEYWORDS: Record<string, string[]> = {
  "/admin": ["dashboard", "home", "stats"],
  "/admin/leads": ["customers", "subbies", "people", "pipeline"],
  "/admin/whatsapp": ["messages", "inbox", "chat", "sms"],
  "/admin/cis-documents": ["uploads", "utr"],
  "/admin/bank-statements": ["uploads", "statements"],
  "/admin/payments": ["stripe", "fees", "billing"],
  "/admin/return-declarations": ["declarations"],
  "/admin/contact-enquiries": ["messages", "contact form"],
  "/admin/lead-imports": ["cohorts", "consent", "provenance"],
  "/admin/audit": ["trail", "history", "who did what"],
  "/admin/admins": ["staff", "team", "invite", "roles"],
  "/admin/profile": ["me", "my name", "avatar", "settings"],
};

function toDestination(
  item: { label: string; href: string; icon: LucideIcon },
  group: PaletteGroup,
): PaletteDestination {
  return { ...item, group, keywords: NAV_KEYWORDS[item.href] ?? [] };
}

/**
 * Every admin destination, in palette order. A function rather than a const so the
 * arrays are read at call time — the nav module is the source of truth, and nothing here
 * caches a stale copy of it.
 */
export function paletteDestinations(): PaletteDestination[] {
  return [
    ...ADMIN_NAV_MAIN.map((i) => toDestination(i, "Go to")),
    ...ADMIN_NAV_SECONDARY.map((i) => toDestination(i, "Go to")),
    ...ADMIN_NAV_RECORDS.items.map((i) => toDestination(i, "Records")),
    ...ADMIN_NAV_ACCOUNT.map((i) => toDestination(i, "Account")),
  ];
}

export type PaletteActionId = "switch-theme" | "log-out";

export interface PaletteAction {
  id: PaletteActionId;
  label: string;
  icon: LucideIcon;
  keywords: string[];
}

/**
 * Non-navigation commands. Ids only — the effect belongs to the client component, which
 * is where the theme context and the sign-out form live.
 */
export const PALETTE_ACTIONS: PaletteAction[] = [
  {
    id: "switch-theme",
    label: "Switch theme (light / dark)",
    icon: SunMoon,
    keywords: ["dark mode", "light mode", "appearance"],
  },
  {
    id: "log-out",
    label: "Log out",
    icon: LogOut,
    keywords: ["sign out", "signout", "exit"],
  },
];

/**
 * Case-insensitive substring match over a label and its keywords. An empty query
 * matches everything, so the palette opens showing the full list.
 *
 * This is why the palette runs cmdk with `shouldFilter={false}`: the lead / enquiry /
 * WhatsApp rows arrive already matched by the server, and cmdk's fuzzy scorer would be
 * free to drop one of them (a uuid fragment scores terribly). Filtering only the static
 * items, with one tested function, keeps "what shows up" answerable.
 */
export function matchesQuery(query: string, haystacks: string[]): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return haystacks.some((h) => h.toLowerCase().includes(needle));
}
