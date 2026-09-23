/**
 * Journey drop-off: WHICH STEP loses people.
 *
 * ⚠️ DELIBERATELY NOT the older FunnelCard, which stays. That one answers a
 * business question (how many leads become filed returns and revenue) and ends
 * in Filed and Paid; this one answers a product question and ends at the form.
 * Two stages overlap. That is accepted: they have different denominators, and
 * merging them would force one of the two questions to be asked badly.
 *
 * TWO BANDS, SCALED DIFFERENTLY. The arithmetic lives in lib/journey/funnel.ts;
 * this file formats and does none, so each caveat has exactly one home.
 *
 * ⚠️ BARS ON THE PRE-CAPTURE BAND ONLY, matching FunnelCard.tsx's track+fill
 * markup (copied, not imported — the two funnels stay independent). The station
 * band renders NO bar, on purpose: a bar is a proportion, and buildStationBand
 * deliberately carries no percentage because at one or two leads a rate is
 * noise that outlives its denominator — a bar would smuggle that same
 * misleading proportion back in graphically.
 */

import { Waypoints } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  buildPreCaptureBand,
  buildStationBand,
  type PreCaptureCounts,
  type StationCounts,
} from "@/lib/journey/funnel";

/** "–" for an unreadable table, so it never reads as a real zero. */
function fmtCount(count: number | null): string {
  return count === null ? "–" : count.toLocaleString();
}

/** Trim a trailing ".0" so 80.0 renders as "80%". */
function fmtPct(pct: number): string {
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

export function JourneyFunnelCard({
  pre,
  stations,
  windowDays,
}: {
  pre: PreCaptureCounts;
  stations: StationCounts;
  windowDays: number;
}) {
  const preRows = buildPreCaptureBand(pre);
  const stationRows = buildStationBand(stations);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Waypoints className="size-4 text-primary" />
          Journey drop-off
        </CardTitle>
        <CardDescription>
          Where people stop. The two halves are counted differently and are not
          comparable with each other.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <section className="space-y-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold">
              Before capture (last {windowDays} days)
            </h3>
            <p className="text-xs text-muted-foreground">
              Anonymous, so these cannot be tied to a person. Crawler traffic
              cannot be separated from human here, so treat this band as
              directional only.
            </p>
          </div>
          {preRows.map((row) => (
            <div key={row.label} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium">{row.label}</span>
                <span className="flex items-baseline gap-2">
                  <span className="text-sm font-semibold tabular-nums">
                    {fmtCount(row.count)}
                  </span>
                  <span className="w-14 text-right text-xs tabular-nums text-muted-foreground">
                    {row.conversion === null ? "" : fmtPct(row.conversion)}
                  </span>
                </span>
              </div>
              {/* Track + fill, same shape as FunnelCard: the fill is scaled
                  against the largest pre-capture stage (see funnel.ts). */}
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width]"
                  style={{ width: `${row.widthPct}%` }}
                />
              </div>
            </div>
          ))}
          <div className="flex gap-4 text-xs text-muted-foreground">
            <span>
              Turned away, over the VAT limit: {fmtCount(pre.vatGate)}
            </span>
            <span>Turned away, region: {fmtCount(pre.regionGate)}</span>
          </div>
        </section>

        <section className="space-y-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold">After capture, by step</h3>
            <p className="text-xs text-muted-foreground">
              Counts of leads, not rates. At this volume a percentage would be
              noise.
            </p>
            {/* AI review has no page of its own (#556 is designed, not built), so nobody can
                ever be served it and its Reached count stays 0 by construction, not because
                everyone drops off there. Phrased without the word "reached" so it doesn't
                collide with the column header text in a11y queries. */}
            <p className="text-xs text-muted-foreground">
              AI review has no page of its own yet, so it always shows 0 in that
              column.
            </p>
          </div>
          <div className="flex justify-end gap-6 text-xs text-muted-foreground">
            <span className="w-16 text-right">Reached</span>
            <span className="w-16 text-right">Completed</span>
          </div>
          {stationRows.map((row) => (
            <div
              key={row.station}
              className="flex items-baseline justify-between gap-3"
            >
              <span className="text-sm font-medium">{row.label}</span>
              <span className="flex items-baseline gap-6">
                <span className="w-16 text-right text-sm tabular-nums">
                  {fmtCount(row.reached)}
                </span>
                <span className="w-16 text-right text-sm font-semibold tabular-nums">
                  {fmtCount(row.completed)}
                </span>
              </span>
            </div>
          ))}
        </section>
      </CardContent>
    </Card>
  );
}
