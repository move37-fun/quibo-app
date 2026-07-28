/**
 * Pipeline funnel for the admin overview — one row per stage: label, count, an amber
 * bar scaled by `widthPct`, and the conversion from the previous stage.
 *
 * Plain CSS bars rather than recharts: the shape is a list of proportional widths, so
 * a chart library would ship client JS to draw five divs. Server-safe throughout.
 *
 * Stages arrive fully derived from lib/admin/funnel.ts — this file formats and does
 * no arithmetic, so the "conversion is a stage ratio, not cohort retention" caveat
 * has exactly one home (that module) and is surfaced here as a caption.
 */

import { Filter } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { FunnelStage } from "@/lib/admin/funnel";

/** "—" for an unreadable table, so it never reads as a real zero. */
function fmtCount(count: number | null): string {
  return count === null ? "—" : count.toLocaleString();
}

/** Trim a trailing ".0" so 80.0 renders as "80%". */
function fmtPct(pct: number): string {
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

export function FunnelCard({ stages }: { stages: FunnelStage[] }) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Filter className="size-4 text-primary" />
          Pipeline funnel
        </CardTitle>
        <CardDescription>
          Counted from the records themselves — uploads, declarations and
          succeeded charges — except <strong>Filed</strong>, which only the
          recorded lead status knows. Percentages compare each stage&apos;s
          total with the one above it; they do not track individual leads
          through the pipeline.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {stages.map((stage) => (
          <div key={stage.key} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex items-baseline gap-2 text-sm font-medium">
                {stage.label}
                {stage.source === "status" ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    from recorded status
                  </span>
                ) : null}
              </span>
              <span className="flex items-baseline gap-2">
                <span className="text-sm font-semibold tabular-nums">
                  {fmtCount(stage.count)}
                </span>
                <span className="w-14 text-right text-xs tabular-nums text-muted-foreground">
                  {stage.conversion === null ? "" : fmtPct(stage.conversion)}
                </span>
              </span>
            </div>
            {/* Track + fill. The fill is scaled against the largest stage, so an
                out-of-order stage stays inside the track (see funnel.ts). */}
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${stage.widthPct}%` }}
              />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
