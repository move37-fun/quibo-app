/**
 * Admin sidebar navigation. Top-level links (Overview, Leads, Messaging, Users)
 * plus one collapsible "Records" group for the read-only data tables. Icons are
 * lucide components. Drives components/admin/AppSidebar.tsx.
 */

import {
  CreditCard,
  FileCheck2,
  FileText,
  FlaskConical,
  FolderOpen,
  LayoutDashboard,
  type LucideIcon,
  Mail,
  MessageCircle,
  PlayCircle,
  ScanText,
  ScrollText,
  UserRound,
  Users,
  UsersRound,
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

/**
 * The WhatsApp inbox's href, exported so AppSidebar's awaiting-reply badge condition
 * (`item.href === WHATSAPP_NAV_HREF`) can't drift from the entry below — a renamed route
 * would otherwise silently stop matching and the badge would just disappear.
 */
export const WHATSAPP_NAV_HREF = "/admin/whatsapp";

/** Primary links, shown above the Records group. */
export const ADMIN_NAV_MAIN: NavLink[] = [
  { label: "Overview", href: "/admin", icon: LayoutDashboard },
  { label: "Leads", href: "/admin/leads", icon: Users },
  { label: "AI testing", href: "/admin/ai-testing", icon: FlaskConical },
  { label: "Messaging", href: WHATSAPP_NAV_HREF, icon: MessageCircle },
  { label: "Journey video", href: "/admin/journey-video", icon: PlayCircle },
  {
    label: "Offer hero video",
    href: "/admin/offer-hero-video",
    icon: PlayCircle,
  },
];

/** Collapsible group of read-only record tables. */
export const ADMIN_NAV_RECORDS: NavGroup = {
  label: "Records",
  icon: FolderOpen,
  items: [
    { label: "AI review", href: "/admin/ai-review", icon: ScanText },
    { label: "Documents", href: "/admin/documents", icon: FileText },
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
  { label: "Users", href: "/admin/admins", icon: UsersRound },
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

/**
 * Canonicalise a pathname for route comparison: a trailing slash is URL formatting,
 * not a deeper route, so "/admin/leads/" and "/admin/leads" are the same page. A
 * lone "/" is kept as-is — stripping it would leave an empty string.
 */
function canonicalPath(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/** True when `pathname` is within `href` (exact for /admin, prefix otherwise). */
export function navIsActive(pathname: string, href: string): boolean {
  // Compare canonically, so "/admin/" still highlights Overview rather than nothing.
  // `href` comes from the nav arrays above and never carries a trailing slash.
  const path = canonicalPath(pathname);
  // Transaction-review deep links remain under their original URL after the list merge.
  if (href === "/admin/documents" && path.startsWith("/admin/bank-statements/"))
    return true;
  if (href === "/admin") return path === "/admin";
  return path === href || path.startsWith(`${href}/`);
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
  // A malformed escape (a bare "%", a truncated "%E0%A4") makes decodeURIComponent
  // throw. This runs inside a client component, so fall back to the raw segment —
  // a slightly ugly crumb beats crashing the admin page on a hand-typed URL.
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    decoded = segment;
  }
  // Measure after decoding, so an escape like %20 counts as the one character it is.
  return decoded.length > 12 ? `${decoded.slice(0, 8)}…` : decoded;
}

/**
 * Breadcrumb trail for an /admin pathname, always rooted at "Overview". Returns a
 * single Overview crumb on /admin; on a section route, [Overview, Section]; on a
 * detail route (e.g. /admin/leads/<id>), [Overview, Section, <short id>]. An
 * unrecognised route falls back to that lone Overview crumb. A trailing slash is
 * ignored. Pure so it can be unit-tested. The last crumb is always the current
 * page, so it carries no href.
 */
export function breadcrumbTrail(pathname: string): Crumb[] {
  // Normalise once so the section match, the isDetail comparison and the leaf split
  // all agree — otherwise "/admin/leads/" reads as a detail page labelled "leads".
  const path = canonicalPath(pathname).replace(
    /^\/admin\/bank-statements\//,
    "/admin/documents/",
  );

  // Longest-prefix match against the known section links (skip the /admin root).
  const section = ALL_NAV_LINKS.filter((l) => l.href !== "/admin")
    .filter((l) => navIsActive(path, l.href))
    .sort((a, b) => b.href.length - a.href.length)[0];

  // No section match — /admin itself, or an unrecognised admin route. Overview is
  // then the current page and the only crumb, so it carries no href: a breadcrumb
  // must never link to the page you're already on.
  if (!section) return [{ label: "Overview" }];

  const isDetail = path !== section.href;
  const trail: Crumb[] = [
    { label: "Overview", href: "/admin" },
    { label: section.label, href: isDetail ? section.href : undefined },
  ];
  if (isDetail) {
    const last = path.split("/").filter(Boolean).pop() ?? "";
    trail.push({ label: shortSegment(last) });
  }
  return trail;
}
