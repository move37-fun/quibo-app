import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * STOCK. No `size` prop, matching the registry exactly.
 *
 * It carried one briefly, purely to mirror the larger Input's horizontal padding —
 * it never changed the height, which stays `min-h-16` at every size. Both axes were
 * removed on 1 Sep 2026 when Input went back to stock; a padding-only size on a
 * control whose partner no longer has one is a knob that lines up with nothing.
 */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        "px-2.5",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
