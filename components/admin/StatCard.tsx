/**
 * Overview metric tile. Icon chip + label + large value, with an optional delta
 * sublabel and an optional dependency-free SVG sparkline. When `href` is set the
 * whole card becomes a link (hover lift). Server-safe.
 *
 * Replaces the old flat "label + number" card on the admin overview.
 */

import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function StatCard({
  label,
  value,
  icon: Icon,
  href,
  sublabel,
  trend,
  className,
}: {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  href?: string;
  sublabel?: ReactNode;
  /** Optional series for a small sparkline (e.g. last 14 days). */
  trend?: number[];
  className?: string;
}) {
  const body = (
    <Card
      className={cn(
        "h-full transition-colors",
        href && "hover:border-primary/40 hover:bg-accent/40",
        className,
      )}
    >
      <CardContent className="flex items-start justify-between gap-3 p-4">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Icon className="size-4" />
            </span>
            <span className="truncate text-sm font-medium text-muted-foreground">
              {label}
            </span>
          </div>
          <p className="text-3xl font-semibold tabular-nums">{value}</p>
          {sublabel ? (
            <p className="text-xs text-muted-foreground">{sublabel}</p>
          ) : null}
        </div>
        {trend && trend.length > 1 ? (
          <Sparkline data={trend} className="mt-1 shrink-0" />
        ) : null}
      </CardContent>
    </Card>
  );

  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

/**
 * Minimal inline sparkline — a normalised polyline in the amber primary colour.
 * No chart library: it's a decorative micro-trend, so plain SVG keeps it cheap.
 */
function Sparkline({
  data,
  width = 72,
  height = 28,
  className,
}: {
  data: number[];
  width?: number;
  height?: number;
  className?: string;
}) {
  const max = Math.max(...data, 1);
  const min = Math.min(...data, 0);
  const span = max - min || 1;
  const step = data.length > 1 ? width / (data.length - 1) : width;
  const points = data
    .map((v, i) => {
      const x = i * step;
      // Invert y (SVG origin top-left); pad 2px top/bottom so the stroke isn't clipped.
      const y = height - 2 - ((v - min) / span) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <polyline
        points={points}
        stroke="var(--primary)"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
