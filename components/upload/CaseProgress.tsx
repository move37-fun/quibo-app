import { CASE_RESPONSE_TIME } from "@/config/case-status";
import {
  CASE_STAGE_COPY,
  CASE_STAGES,
  type CaseStage,
  nextStepLine,
} from "@/lib/case-status/progress";
import { cn } from "@/lib/utils";

/**
 * "Where is my case?" — the panel a subbie returns to their upload link to see.
 *
 * Aaron, reviewing the staging upload flow on 3 Jul 2026: as a customer he'd
 * want to check progress and get an indication of how long before a response.
 * This is the progress half. The timeframe half is deliberately absent until
 * somebody sets one — see config/case-status.ts.
 *
 * NO FIGURES. This is reachable from a link with no account behind it, so it
 * says where the case is and never what it is worth.
 *
 * Server component: it renders a stage the page already resolved, and holds no
 * state of its own.
 */
export function CaseProgress({ stage }: { stage: CaseStage }) {
  const current = CASE_STAGES.indexOf(stage);
  const copy = CASE_STAGE_COPY[stage];

  return (
    <section
      data-slot="case-progress"
      aria-label="Your case"
      className="border-border bg-card rounded-xl border p-5"
    >
      {/* The step markers. `aria-current` rather than colour alone carries the
          position for a screen reader, and the labels are always rendered — a
          progress bar nobody can read the stages of is decoration. */}
      <ol className="mb-4 flex items-center gap-2">
        {CASE_STAGES.map((s, i) => {
          const done = i <= current;
          return (
            <li
              key={s}
              aria-current={i === current ? "step" : undefined}
              className="flex flex-1 flex-col gap-1.5"
            >
              <span
                aria-hidden
                className={cn(
                  "h-1.5 rounded-full",
                  done ? "bg-primary" : "bg-border",
                )}
              />
              <span
                className={cn(
                  "text-xs font-medium",
                  done ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {CASE_STAGE_COPY[s].label}
              </span>
            </li>
          );
        })}
      </ol>

      <h2 className="text-lg font-semibold">{copy.title}</h2>
      <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
        {nextStepLine(stage, CASE_RESPONSE_TIME)}
      </p>
    </section>
  );
}
