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
  ShieldCheck,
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
  ],
};

/** Links shown after the Records group. */
export const ADMIN_NAV_SECONDARY: NavLink[] = [
  { label: "Admins", href: "/admin/admins", icon: ShieldCheck },
];

/** True when `pathname` is within `href` (exact for /admin, prefix otherwise). */
export function navIsActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}
