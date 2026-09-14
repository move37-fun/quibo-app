import { CASE_RESPONSE_TIME } from "@/config/case-status";
import { type JourneyRailModel, journeyCaption } from "@/lib/journey/stations";
import { cn } from "@/lib/utils";

/**
 * The journey rail: where a subbie is, and how much is left.
 *
 * Replaced the three-stage `CaseProgress` panel on 2026-09-14. That panel
 * reported where OUR work stood; this reports where the SUBBIE is, which is the
 * question James could not answer on the done screen while the panel was on it.
 *
 * NO FIGURES. Reachable from a link with no account behind it, so it says where
 * the case is and never what it is worth.
 *
 * Plain function component: no hooks, no data access, no `server-only` in its
 * graph, so a Server Component page and the client calculator can both render
 * it. Props stay serialisable, which is also why stations are not clickable:
 * a handler would trip `test/no-function-props-from-server-components.test.ts`.
 */
export function JourneyRail({ stations }: { stations: JourneyRailModel[] }) {
  if (stations.length === 0) return null;

  const current = stations.find((s) => s.state === "current");

  return (
    <section
      data-slot="journey-rail"
      aria-label="Your progress"
      className="w-full"
    >
      <ol className="flex items-start gap-1.5">
        {stations.map((entry) => (
          <li
            key={entry.station}
            data-state={entry.state}
            aria-current={entry.state === "current" ? "step" : undefined}
            className="flex flex-1 flex-col gap-1.5"
          >
            {/* The bar is the marker. The four states differ by shape and
                typography, not colour alone: done is solid, current is solid
                with a ring and bolder label, upcoming is muted, and passed
                without sending has a dashed border. */}
            <span
              aria-hidden
              className={cn(
                "h-1.5 rounded-full border border-transparent",
                entry.state === "done" && "bg-primary",
                entry.state === "current" &&
                  "bg-primary ring-2 ring-primary/40 ring-offset-2 ring-offset-background",
                entry.state === "upcoming" && "bg-border",
                entry.state === "passed_without_sending" &&
                  "border-dashed border-primary/50 bg-transparent",
              )}
            />
            <span
              className={cn(
                "text-[11px] leading-tight sm:text-xs",
                entry.state === "current" && "font-semibold",
                entry.state !== "current" && "font-medium",
                entry.state === "upcoming"
                  ? "text-muted-foreground"
                  : "text-foreground",
              )}
            >
              {entry.label}
            </span>
          </li>
        ))}
      </ol>

      {current && (
        <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
          {/* The WHOLE model, not `current.station`: the caption is chosen from
              whether this station's artefact has actually arrived, and the
              position alone cannot answer that. */}
          {journeyCaption(current, CASE_RESPONSE_TIME)}
        </p>
      )}
    </section>
  );
}
