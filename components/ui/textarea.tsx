import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * LOCAL DIVERGENCE FROM THE REGISTRY — see the note in input.tsx. Textarea needs less
 * than Input does: it is already text-base with min-h-16, so `lg` only matches the
 * larger Input's horizontal padding. Height stays a call-site decision.
 */
function Textarea({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"textarea"> & { size?: "default" | "lg" }) {
  return (
    <textarea
      data-slot="textarea"
      data-size={size}
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        "data-[size=default]:px-2.5 data-[size=lg]:px-3",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
