import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * LOCAL DIVERGENCE FROM THE REGISTRY. Upstream base-nova hard-codes h-8 with no size
 * variant; the customer flow needs a larger touch target where height, padding and
 * font size scale together. A future `shadcn add input` will show this as a diff —
 * it is an intentional local addition, not drift. See
 * docs/superpowers/specs/2026-08-10-shadcn-base-ui-customer-flow-design.md §3.2.
 *
 * `size` shadows the native input `size` attribute, which this codebase never uses.
 */
function Input({
  className,
  type,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"input">, "size"> & {
  size?: "default" | "lg";
}) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      data-size={size}
      className={cn(
        "w-full min-w-0 rounded-lg border border-input bg-transparent transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        "data-[size=default]:h-8 data-[size=default]:px-2.5 data-[size=default]:py-1 data-[size=default]:text-base md:data-[size=default]:text-sm",
        "data-[size=lg]:h-11 data-[size=lg]:px-3 data-[size=lg]:py-2 data-[size=lg]:text-base",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
