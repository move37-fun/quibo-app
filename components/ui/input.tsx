import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * STOCK. No `size` prop, matching the registry exactly.
 *
 * This carried a local `size` axis (`default` h-8 / `lg` h-11, later h-9) added on
 * 10 Aug 2026 for a larger touch target in the customer flow. It was removed on
 * 1 Sep 2026 — Gabriel's call — to keep to shadcn's own values.
 *
 * ⚠️ DO NOT RE-ADD IT WITHOUT MOVING BUTTON TOO. That axis is what made `lg` mean
 * 36px on a Button and 44px on an Input, so a field and its own submit button
 * disagreed by 8px. Stock has no such problem because there is nothing to disagree
 * with: Input is h-8 and Button's DEFAULT is h-8, so an unqualified pair lines up
 * by construction. shadcn's own answer to laying them out together is
 * `<Field orientation="horizontal">` — already in this repo, stock — not matched
 * size props.
 *
 * The height is below the 44px touch-target guidance. That is upstream's value and
 * was accepted knowingly, twice.
 *
 * `text-base md:text-sm` is stock and worth not "tidying": iOS zooms the viewport
 * when a focused input's text is under 16px, so the mobile size has to stay 16px.
 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "w-full min-w-0 rounded-lg border border-input bg-transparent transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        "h-8 px-2.5 py-1 text-base md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
