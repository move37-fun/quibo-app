/**
 * Compact per-table row counts for the foot of the admin overview.
 *
 * Replaces the seven full-size metric tiles that used to head the page. A row count
 * is navigation and a sanity check ("is that table populated?"), not a question anyone
 * opens the dashboard to ask — so it keeps the link and the degradation-to-"–" the
 * tiles gave, at a fraction of the vertical space, below the funnel and the queue.
 *
 * Server-safe: plain Links.
 */

import type { LucideIcon } from "lucide-react";
import Link from "next/link";

export interface RecordLink {
  label: string;
  icon: LucideIcon;
  href: string;
  /** Null renders "–": the table could not be read, which is not the same as 0. */
  count: number | null;
}

export function RecordsStrip({ records }: { records: RecordLink[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {records.map(({ label, icon: Icon, href, count }) => (
        <Link
          key={href}
          href={href}
          className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs transition-colors hover:border-primary/40 hover:bg-accent/40"
        >
          <Icon className="size-3.5 text-muted-foreground" />
          <span className="text-muted-foreground">{label}</span>
          <span className="font-semibold tabular-nums">
            {count === null ? "–" : count.toLocaleString()}
          </span>
        </Link>
      ))}
    </div>
  );
}
