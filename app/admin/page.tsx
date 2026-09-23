/**
 * Admin overview, built around two questions rather than seven row counts:
 *
 *   1. "What needs doing right now?" — the action queue, derived from objective
 *      evidence (unanswered inbound messages, declined charges, missing paperwork).
 *   2. "Where do leads fall out?" — the pipeline funnel.
 *
 * Everything below those is context: the 14-day leads trend, the newest leads, and a
 * compact records strip that keeps the per-table navigation the old tiles provided.
 *
 * A thin renderer by design — all fetching, grouping and arithmetic live in
 * getOverview() (service-role, each metric independently guarded, so a
 * not-yet-migrated table degrades to "–"/empty rather than crashing the page).
 */

import {
  CreditCard,
  FileCheck2,
  FileText,
  Landmark,
  LayoutDashboard,
  Mail,
  MessageCircle,
  Users,
} from "lucide-react";
import Link from "next/link";
import { ActionQueue } from "@/components/admin/ActionQueue";
import { FunnelCard } from "@/components/admin/FunnelCard";
import { JourneyFunnelCard } from "@/components/admin/JourneyFunnelCard";
import { LeadsTrendChart } from "@/components/admin/OverviewCharts";
import { PageHeader } from "@/components/admin/PageHeader";
import { type RecordLink, RecordsStrip } from "@/components/admin/RecordsStrip";
import { StatCard } from "@/components/admin/StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getJourneyCounts } from "@/lib/admin/journey-counts";
import { getOverview } from "@/lib/admin/overview";

export const dynamic = "force-dynamic";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function fmtDate(value: string | null): string {
  return value ? dateFmt.format(new Date(value)) : "–";
}

/** Delta sublabel for the leads card, comparing the last 7d to the previous 7d. */
function leadsSublabel(last7: number | null, prev7: number | null): string {
  if (last7 === null) return "last 7 days";
  if (prev7 === null || prev7 === 0) return `${last7} in the last 7 days`;
  const diff = last7 - prev7;
  const arrow = diff > 0 ? "▲" : diff < 0 ? "▼" : "–";
  return `${last7} in 7d · ${arrow} ${Math.abs(diff)} vs prev`;
}

export default async function AdminOverviewPage() {
  // Two independent reads, run concurrently rather than as a second sequential
  // await, so the journey drop-off card costs the page no extra round trip.
  const [overview, journey] = await Promise.all([
    getOverview(),
    getJourneyCounts(30),
  ]);

  // Leads is deliberately absent: it gets its own StatCard with a trend, and the
  // funnel's first stage already carries the live count.
  const records: RecordLink[] = [
    {
      label: "CIS documents",
      icon: FileText,
      href: "/admin/cis-documents",
      count: overview.counts.cis_documents,
    },
    {
      label: "Bank statements",
      icon: Landmark,
      href: "/admin/bank-statements",
      count: overview.counts.bank_statement_uploads,
    },
    {
      label: "Payments",
      icon: CreditCard,
      href: "/admin/payments",
      count: overview.counts.payments,
    },
    {
      label: "Declarations",
      icon: FileCheck2,
      href: "/admin/return-declarations",
      count: overview.counts.return_declarations,
    },
    {
      label: "Contact enquiries",
      icon: Mail,
      href: "/admin/contact-enquiries",
      count: overview.counts.contact_enquiries,
    },
    {
      label: "WhatsApp",
      icon: MessageCircle,
      href: "/admin/whatsapp",
      count: overview.counts.whatsapp_messages,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={LayoutDashboard}
        title="Overview"
        description="What needs doing, and where leads fall out."
      />

      {/* 1. The work. Top billing: this is the only part that is actionable. */}
      <ActionQueue queue={overview.queue} />

      {/* 2. The shape of the pipeline. */}
      <FunnelCard stages={overview.funnel} />
      <JourneyFunnelCard
        pre={journey.pre}
        stations={journey.stations}
        windowDays={journey.windowDays}
      />

      {/* 3. Context: volume over time, plus what just came in. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Leads: last 14 days</CardTitle>
          </CardHeader>
          <CardContent>
            <LeadsTrendChart data={overview.leads.series} />
          </CardContent>
        </Card>

        <div className="space-y-4">
          <StatCard
            label="Leads"
            icon={Users}
            href="/admin/leads"
            value={
              overview.leads.total === null
                ? "–"
                : overview.leads.total.toLocaleString()
            }
            sublabel={leadsSublabel(overview.leads.last7, overview.leads.prev7)}
            trend={overview.leads.series.map((d) => d.count)}
          />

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
                            {lead.product || "–"}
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
      </div>

      {/* 4. Navigation to the raw records. */}
      <RecordsStrip records={records} />
    </div>
  );
}
