/**
 * Admin overview. A grouped grid of metric StatCards (per operational table), a
 * 14-day leads trend chart, and a recent-activity panel (latest leads + events).
 * All data comes from getOverview() (service-role, each metric guarded) so a
 * not-yet-migrated table degrades to "—"/empty rather than crashing the page.
 */

import {
  CreditCard,
  FileCheck2,
  FileText,
  Landmark,
  LayoutDashboard,
  type LucideIcon,
  Mail,
  MessageCircle,
  Users,
} from "lucide-react";
import Link from "next/link";
import { LeadsTrendChart } from "@/components/admin/OverviewCharts";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatCard } from "@/components/admin/StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getOverview, type OverviewTable } from "@/lib/admin/overview";

export const dynamic = "force-dynamic";

// Presentation for each metric tile — label, icon, and where clicking it goes.
const TILE_META: Record<
  OverviewTable,
  { label: string; icon: LucideIcon; href?: string }
> = {
  leads: { label: "Leads", icon: Users, href: "/admin/leads" },
  cis_documents: {
    label: "CIS documents",
    icon: FileText,
    href: "/admin/cis-documents",
  },
  bank_statement_uploads: {
    label: "Bank statements",
    icon: Landmark,
    href: "/admin/bank-statements",
  },
  payments: { label: "Payments", icon: CreditCard, href: "/admin/payments" },
  return_declarations: {
    label: "Declarations",
    icon: FileCheck2,
    href: "/admin/return-declarations",
  },
  contact_enquiries: {
    label: "Contact enquiries",
    icon: Mail,
    href: "/admin/contact-enquiries",
  },
  whatsapp_messages: {
    label: "WhatsApp",
    icon: MessageCircle,
    href: "/admin/whatsapp",
  },
};

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function fmtDate(value: string | null): string {
  return value ? dateFmt.format(new Date(value)) : "—";
}

/** "calc_done" → "Calc done" for the events feed. */
function humanizeEvent(type: string | null): string {
  if (!type) return "Event";
  const s = type.replace(/[_-]+/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Delta sublabel for the leads card, comparing the last 7d to the previous 7d. */
function leadsSublabel(last7: number | null, prev7: number | null): string {
  if (last7 === null) return "last 7 days";
  if (prev7 === null || prev7 === 0) return `${last7} in the last 7 days`;
  const diff = last7 - prev7;
  const arrow = diff > 0 ? "▲" : diff < 0 ? "▼" : "—";
  return `${last7} in 7d · ${arrow} ${Math.abs(diff)} vs prev`;
}

export default async function AdminOverviewPage() {
  const overview = await getOverview();
  const tables = Object.keys(TILE_META) as OverviewTable[];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={LayoutDashboard}
        title="Overview"
        description="Operational snapshot across the Quibo pipeline."
      />

      {/* Metric tiles. Leads gets a sparkline + 7d delta; the rest are counts. */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {tables.map((table) => {
          const meta = TILE_META[table];
          const count = overview.counts[table];
          const isLeads = table === "leads";
          return (
            <StatCard
              key={table}
              label={meta.label}
              icon={meta.icon}
              href={meta.href}
              value={count === null ? "—" : count.toLocaleString()}
              sublabel={
                isLeads
                  ? leadsSublabel(overview.leads.last7, overview.leads.prev7)
                  : undefined
              }
              trend={
                isLeads ? overview.leads.series.map((d) => d.count) : undefined
              }
            />
          );
        })}
      </div>

      {/* Trend chart + recent leads. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Leads — last 14 days</CardTitle>
          </CardHeader>
          <CardContent>
            <LeadsTrendChart data={overview.leads.series} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Recent leads</CardTitle>
          </CardHeader>
          <CardContent>
            {overview.recentLeads.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No leads yet.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {overview.recentLeads.map((lead) => (
                  <li key={lead.id}>
                    <Link
                      href={`/admin/leads/${lead.id}`}
                      className="flex items-center justify-between gap-3 py-2.5 transition-colors hover:text-primary"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">
                          {lead.name || lead.email || "Unnamed lead"}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {lead.product || "—"}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {fmtDate(lead.created_at)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent analytics events. */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Recent activity</CardTitle>
        </CardHeader>
        <CardContent>
          {overview.recentEvents.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No events recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {overview.recentEvents.map((event) => (
                <li
                  key={event.id}
                  className="flex items-center justify-between gap-3 py-2 text-sm"
                >
                  <span className="font-medium">
                    {humanizeEvent(event.type)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {fmtDate(event.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
