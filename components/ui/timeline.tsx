import type * as React from "react";
import { cn } from "@/lib/utils";

/** Lightweight timeline primitives, adapted from the supplied User View block. */
export function Timeline({ className, ...props }: React.ComponentProps<"ol">) {
  return <ol className={cn("space-y-0", className)} {...props} />;
}

export function TimelineItem({
  className,
  ...props
}: React.ComponentProps<"li">) {
  return (
    <li
      className={cn("grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3", className)}
      {...props}
    />
  );
}

export function TimelineDot({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "col-start-1 row-start-1 mt-1.5 size-3 rounded-full border-[3px] border-primary bg-background",
        className,
      )}
      {...props}
    />
  );
}

export function TimelineLine({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "col-start-1 row-start-2 mx-auto min-h-6 w-px bg-border",
        className,
      )}
      {...props}
    />
  );
}

export function TimelineHeading({
  className,
  ...props
}: React.ComponentProps<"h3">) {
  return (
    <h3
      className={cn("col-start-2 row-start-1 text-sm font-medium", className)}
      {...props}
    />
  );
}

export function TimelineContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "col-start-2 row-start-2 pb-4 text-xs text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function TimelineTag({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}
