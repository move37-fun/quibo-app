/**
 * Admin sidebar navigation. Top-level links (Overview, Leads, WhatsApp, Admins)
 * plus one collapsible "Records" group for the read-only data tables. Icons are
 * lucide components. Drives components/admin/AppSidebar.tsx.
 */

import {
  CreditCard,
  FileCheck2,
  FileText,
  FolderOpen,
  Landmark,
  LayoutDashboard,
  type LucideIcon,
  Mail,
  MessageCircle,
  ScrollText,
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";

export interface NavLink {
  label: string;
  href: string;
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  icon: LucideIcon;
  items: { label: string; href: string; icon: LucideIcon }[];
}

/** Primary links, shown above the Records group. */
export const ADMIN_NAV_MAIN: NavLink[] = [
  { label: "Overview", href: "/admin", icon: LayoutDashboard },
  { label: "Leads", href: "/admin/leads", icon: Users },
  { label: "WhatsApp", href: "/admin/whatsapp", icon: MessageCircle },
];

/** Collapsible group of read-only record tables. */
export const ADMIN_NAV_RECORDS: NavGroup = {
  label: "Records",
  icon: FolderOpen,
  items: [
    { label: "CIS documents", href: "/admin/cis-documents", icon: FileText },
    {
      label: "Bank statements",
      href: "/admin/bank-statements",
      icon: Landmark,
    },
    { label: "Payments", href: "/admin/payments", icon: CreditCard },
    {
      label: "Declarations",
      href: "/admin/return-declarations",
      icon: FileCheck2,
    },
    {
      label: "Contact enquiries",
      href: "/admin/contact-enquiries",
      icon: Mail,
    },
    { label: "Audit log", href: "/admin/audit", icon: ScrollText },
  ],
};

/** Links shown after the Records group. */
export const ADMIN_NAV_SECONDARY: NavLink[] = [
  { label: "Admins", href: "/admin/admins", icon: ShieldCheck },
];

/**
 * Account-scoped destinations. Reached from the sidebar footer account menu, NOT
 * rendered in the nav body — "edit my own profile" is an account action, not a
 * section of the dashboard. Listed here so breadcrumbTrail still resolves a proper
 * crumb for it (ALL_NAV_LINKS below is what that match runs against).
 */
export const ADMIN_NAV_ACCOUNT: NavLink[] = [
  { label: "Profile", href: "/admin/profile", icon: UserRound },
];

/** True when `pathname` is within `href` (exact for /admin, prefix otherwise). */
export function navIsActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface Crumb {
  label: string;
  /** Present when the crumb is a link (i.e. not the current page). */
  href?: string;
}

// Every top-level destination, flattened, for prefix matching. Includes the account
// links so a page reachable only from the footer menu still gets a breadcrumb.
const ALL_NAV_LINKS: NavLink[] = [
  ...ADMIN_NAV_MAIN,
  ...ADMIN_NAV_RECORDS.items,
  ...ADMIN_NAV_SECONDARY,
  ...ADMIN_NAV_ACCOUNT,
];

/** Shorten a UUID-ish trailing segment for display (e.g. a lead id). */
function shortSegment(segment: string): string {
  const decoded = decodeURIComponent(segment);
  return decoded.length > 12 ? `${decoded.slice(0, 8)}…` : decoded;
}

/**
 * Breadcrumb trail for an /admin pathname, always rooted at "Overview". Returns a
 * single Overview crumb on /admin; on a section route, [Overview, Section]; on a
 * detail route (e.g. /admin/leads/<id>), [Overview, Section, <short id>]. Pure so
 * it can be unit-tested. The last crumb is the current page (no href).
 */
export function breadcrumbTrail(pathname: string): Crumb[] {
  const overview: Crumb = { label: "Overview", href: "/admin" };
  if (pathname === "/admin") return [{ label: "Overview" }];

  // Longest-prefix match against the known section links (skip the /admin root).
  const section = ALL_NAV_LINKS.filter((l) => l.href !== "/admin")
    .filter((l) => navIsActive(pathname, l.href))
    .sort((a, b) => b.href.length - a.href.length)[0];

  if (!section) return [overview];

  const isDetail = pathname !== section.href;
  const trail: Crumb[] = [
    overview,
    { label: section.label, href: isDetail ? section.href : undefined },
  ];
  if (isDetail) {
    const last = pathname.split("/").filter(Boolean).pop() ?? "";
    trail.push({ label: shortSegment(last) });
  }
  return trail;
}
