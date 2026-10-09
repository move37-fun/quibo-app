/**
 * Admin overview, built around leads and their progress rather than seven row counts:
 *
 *   1. "Who just came in?" — the lead total, trend and newest leads.
 *   2. "Where do leads fall out?" — the pipeline funnels.
 *
 * A compact records strip at the foot keeps the per-table navigation the old tiles
 * provided.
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
import { FunnelCard } from "@/components/admin/FunnelCard";
import { JourneyFunnelCard } from "@/components/admin/JourneyFunnelCard";
import { LeadsTrendChart } from "@/components/admin/OverviewCharts";
import { PageHeader } from "@/components/admin/PageHeader";
import { RecentLeadsCard } from "@/components/admin/RecentLeadsCard";
import { type RecordLink, RecordsStrip } from "@/components/admin/RecordsStrip";
import { StatCard } from "@/components/admin/StatCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getJourneyCounts } from "@/lib/admin/journey-counts";
import { getOverview } from "@/lib/admin/overview";

export const dynamic = "force-dynamic";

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
        description="Leads and their progress through the claim."
      />

      {/* 1. Leads: volume over time, total and newest arrivals. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Leads: last 14 days</CardTitle>
          </CardHeader>
          <CardContent>
            <LeadsTrendChart data={overview.leads.series} />
          </CardContent>
        </Card>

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
      </div>

      <RecentLeadsCard leads={overview.recentLeads} />

      {/* 2. The shape of the pipeline. */}
      <FunnelCard stages={overview.funnel} />
      <JourneyFunnelCard
        pre={journey.pre}
        stations={journey.stations}
        windowDays={journey.windowDays}
      />

      {/* 3. Navigation to the raw records. */}
      <RecordsStrip records={records} />
    </div>
  );
}
