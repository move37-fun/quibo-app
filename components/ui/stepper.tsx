/**
 * A progress stepper: the shadcn/studio `stepper-02` look, with none of its
 * machinery.
 *
 * STATELESS AND SERVER-SAFE, DELIBERATELY. No hooks, no context, no
 * `"use client"`. Its first consumer, `JourneyRail`, is rendered directly by
 * six Server Component pages AND by a client component
 * (`JourneyRailClient`), so anything that forces one rendering mode breaks the
 * other. `@stepperize/react` is deliberately NOT a dependency: it exists to own
 * step state, and every consumer here derives state server-side already.
 *
 * AN ORDERED LIST, NOT A TABLIST. `role="tab"` with `aria-controls` promises
 * the panel is in this document and that activating the tab reveals it without
 * navigating. Our steps are separate routes reached by document navigation, so
 * that announcement would be false.
 */
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** The one linear state machine, matching `JourneyStationState`. */
export type StepperState = "done" | "current" | "upcoming";

export type StepperOrientation = "horizontal" | "vertical";

export function Stepper({
  orientation = "horizontal",
  responsive = false,
  className,
  children,
}: {
  orientation?: StepperOrientation;
  /**
   * Stack vertically below `md`, in CSS alone.
   *
   * NOT `matchMedia`. The upstream component switches orientation from a
   * media-query listener, which needs state, an effect and a guess at the
   * server-rendered width. A breakpoint class needs none of those and cannot
   * produce a hydration mismatch.
   */
  responsive?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-slot="stepper"
      data-orientation={orientation}
      className={cn(
        "group/stepper w-full",
        responsive && "max-md:[&_[data-slot=stepper-nav]]:flex-col",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function StepperNav({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <ol
      data-slot="stepper-nav"
      className={cn(
        "flex w-full",
        "group-data-[orientation=horizontal]/stepper:flex-row",
        "group-data-[orientation=vertical]/stepper:flex-col",
        className,
      )}
    >
      {children}
    </ol>
  );
}

export function StepperItem({
  state,
  current = false,
  className,
  children,
  ...rest
}: {
  state: StepperState;
  /** Drives `aria-current`. Separate from `state` so a caller can mark the
      current step without the styling implying it is the only interactive one. */
  current?: boolean;
  className?: string;
  children: React.ReactNode;
} & Omit<React.ComponentProps<"li">, "className" | "children">) {
  return (
    <li
      data-slot="stepper-item"
      data-state={state}
      aria-current={current ? "step" : undefined}
      className={cn(
        "group/step relative flex flex-1 flex-col items-start gap-2.5",
        className,
      )}
      {...rest}
    >
      {children}
    </li>
  );
}

export function StepperIndicator({
  state,
  className,
  children,
}: {
  state: StepperState;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <span
      data-slot="stepper-indicator"
      data-state={state}
      className={cn(
        "relative z-10 flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-medium transition-colors",
        state === "upcoming" && "bg-muted text-muted-foreground",
        state === "done" && "bg-primary text-primary-foreground",
        state === "current" &&
          "bg-primary text-primary-foreground ring-2 ring-primary/30 ring-offset-2 ring-offset-background",
        className,
      )}
    >
      {/* A tick rather than the number, so "finished" survives a greyscale
          screen and does not rest on colour alone. */}
      {state === "done" ? <Check aria-hidden className="size-4" /> : children}
    </span>
  );
}

export function StepperTitle({
  state,
  className,
  children,
}: {
  state: StepperState;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      data-slot="stepper-title"
      data-state={state}
      className={cn(
        "text-[11px] leading-tight sm:text-xs",
        state === "current" ? "font-semibold" : "font-medium",
        state === "upcoming" ? "text-muted-foreground" : "text-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StepperSeparator({
  state,
  className,
}: {
  state: StepperState;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-slot="stepper-separator"
      data-state={state}
      className={cn(
        "bg-border group-data-[state=done]/step:bg-primary transition-colors",
        "group-data-[orientation=horizontal]/stepper:absolute group-data-[orientation=horizontal]/stepper:top-4 group-data-[orientation=horizontal]/stepper:left-[calc(2rem+0.5rem)] group-data-[orientation=horizontal]/stepper:right-2 group-data-[orientation=horizontal]/stepper:h-0.5",
        "group-data-[orientation=vertical]/stepper:ml-4 group-data-[orientation=vertical]/stepper:h-6 group-data-[orientation=vertical]/stepper:w-0.5",
        className,
      )}
    />
  );
}
