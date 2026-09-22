"use client";

import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * One step of the questions flow, as the navigation panel sees it.
 *
 * `outstanding` is a COUNT and not a boolean, because the panel's whole job is
 * telling a subbie where the remaining work is: "3 left" sends them to the
 * right step, "not done" only tells them this one is not it.
 */
export interface QuestionStep {
  id: string;
  title: string;
  /** How many cards in this step still need an answer. Zero means done. */
  outstanding: number;
  body: ReactNode;
}

/**
 * The questions step as a navigable multi-step form: a panel listing every
 * step, back/next, and jump-to-any.
 *
 * WHY THIS EXISTS. The step used to be one long scroll of category groups.
 * With a year of statements that is a page a subbie cannot hold in their head:
 * there is no way to see how many kinds of question there are, no way to tell
 * which ones are done, and no way to get back to one they passed without
 * hunting for it. Gabriel asked for the shadcn-studio multi-step pattern,
 * adapted for expense review rather than a quiz.
 *
 * ⛔ IT IS A QUIZ PATTERN ADAPTED, AND TWO OF ITS HABITS ARE DELIBERATELY NOT
 * COPIED:
 *
 * 1. NO GATE ON "NEXT". A quiz makes you answer before advancing. These
 *    questions are a subbie's own expense review, several are genuinely
 *    optional, and the ones that are not are already counted by the confirm
 *    button at the bottom. A gate here would trap somebody on a card they
 *    cannot answer yet (a statement still parsing) with the rest of the form
 *    unreachable behind it.
 * 2. NO "STEP N OF M" AS PROGRESS. Steps are categories, not a sequence of
 *    equal effort: one may hold twelve merchants and the next one card.
 *    Counting them as progress would tell a subbie they were nearly finished
 *    when the biggest step was still ahead. The panel shows what is
 *    outstanding per step instead, which is the honest version of the same
 *    reassurance.
 *
 * ⛔ EVERY STEP STAYS MOUNTED, hidden with `hidden` rather than unmounted.
 * That is not a performance choice, it is the answer to "preserve saved
 * answers while navigating": `CategoryCardGroup` seeds its open state ONCE
 * per mount, so unmounting an inactive step would re-seed it on return and
 * collapse a card the subbie had opened. In-flight drafts in `ExpenseFormPage`
 * are held above this component and survive either way, but the open state
 * does not.
 */
export function QuestionSteps({
  steps,
  activeId,
  onSelect,
}: {
  steps: readonly QuestionStep[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  // A single step is not a multi-step form: the panel and the back/next pair
  // would both be controls that go nowhere, which this repo treats as worse
  // than no control at all.
  if (steps.length <= 1) {
    return <>{steps.map((step) => step.body)}</>;
  }

  const index = Math.max(
    0,
    steps.findIndex((s) => s.id === activeId),
  );
  const previous = index > 0 ? steps[index - 1] : null;
  const next = index < steps.length - 1 ? steps[index + 1] : null;

  return (
    <div
      data-slot="question-steps"
      className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8"
    >
      {/* ⚠️ A NAV, AND ABOVE THE CONTENT ON A PHONE. This audience is on a
          phone, where a sidebar cannot sit beside anything; as a horizontal
          scroller at the top it stays the first thing they see, which is what
          makes "where am I and what is left" answerable at a glance. */}
      <nav
        aria-label="Your questions"
        className="lg:w-56 lg:shrink-0"
        data-slot="question-steps-nav"
      >
        <ol className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
          {steps.map((step, i) => {
            const active = step.id === activeId;
            const done = step.outstanding === 0;
            return (
              <li key={step.id} className="shrink-0 lg:shrink">
                <button
                  type="button"
                  onClick={() => onSelect(step.id)}
                  // ⚠️ `aria-current="step"`, not `aria-selected`: this is a
                  // navigation landmark rather than a tablist, and it is one
                  // in fact as well as in markup — every step is reachable
                  // from here in one press.
                  aria-current={active ? "step" : undefined}
                  // ⛔ AN EXPLICIT NAME, NOT THE CONCATENATED SPANS. Adjacent
                  // spans run together in the accessibility tree, so the
                  // computed name was "Accountant1left to answer" — the exact
                  // defect `CategoryCardGroup`'s trigger was fixed for, where
                  // the test had been accommodating the run-on instead of
                  // catching it.
                  aria-label={
                    done
                      ? `${step.title}, done`
                      : `${step.title}, ${step.outstanding} left to answer`
                  }
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                    active
                      ? "border-primary bg-primary/10 font-medium"
                      : "border-border hover:bg-accent",
                  )}
                >
                  {/* The tick is the completion status, per step. Done is the
                      only state that gets a mark: a number beside an
                      unfinished step says more than an empty circle would. */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums",
                      done
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border",
                    )}
                  >
                    {done ? (
                      <Check className="size-3" strokeWidth={4} />
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    {step.title}
                  </span>
                  {/* ⛔ THE COUNT IS THE POINT OF THE PANEL. Without it a
                      subbie can see which steps are unfinished but not which
                      one holds the work. Visual only here: the accessible
                      name above states it in words, since a bare "3" beside
                      a heading is ambiguous to a screen reader. */}
                  {done ? null : (
                    <span
                      aria-hidden="true"
                      className="text-muted-foreground text-xs tabular-nums"
                    >
                      {step.outstanding}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="min-w-0 flex-1">
        {steps.map((step) => (
          // `hidden` rather than unmounted — see the module doc. `aria-hidden`
          // and `inert` go with it so an inactive step's controls are neither
          // announced nor tabbable while off screen.
          <div
            key={step.id}
            data-slot="question-step"
            data-step-id={step.id}
            hidden={step.id !== activeId}
            inert={step.id !== activeId}
            className="flex flex-col gap-4"
          >
            {step.body}
          </div>
        ))}

        <div className="mt-6 flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={previous === null}
            onClick={() => previous && onSelect(previous.id)}
          >
            <ChevronLeft aria-hidden="true" />
            Back
          </Button>
          {/* ⚠️ NEVER DISABLED BY AN UNANSWERED CARD, only by being last. See
              the module doc: gating this is the quiz habit that would strand
              a subbie on a card they cannot answer yet. */}
          <Button
            type="button"
            variant="outline"
            disabled={next === null}
            onClick={() => next && onSelect(next.id)}
          >
            Next
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
