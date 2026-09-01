import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Only the ACTIVE size's classes are emitted, and unprefixed. They used to be
 * `data-[size=…]:` variants, which compile to an attribute selector (specificity
 * 0,2,0) that outranks any plain utility a call site passes in `className` (0,1,0)
 * — and twMerge can't reconcile them either, since a modifier puts them in a
 * different group. So every call-site padding override was silently dead: the admin
 * table's `pl-8` (its search placeholder ran under the leading icon) and the
 * `pt-2.5` on the upload forms' file inputs.
 *
 * `data-size` stays on the element as the public marker; it just no longer drives
 * this component's own styles. Nothing outside targets it.
 */
// `lg` IS h-9 BECAUSE Button's `lg` IS h-9 — that agreement is the whole point.
// It was h-11 (44px) against a 36px Button, so a field and its own submit button
// were 8px apart and `lg` meant two different things depending on what you put it
// on. Gabriel's call (1 Sep 2026): one name, one height, on shadcn's stock values.
//
// ⚠️ This is BELOW the 44px touch-target guidance the h-11 was chosen for, and that
// was accepted knowingly rather than overlooked. Raise Button, Input, SelectTrigger
// and DatePicker together if it is ever revisited — moving one alone is what
// produced the mismatch this replaced.
//
// `text-base` survives at both sizes deliberately: iOS zooms the viewport when a
// focused input's text is under 16px, so shrinking it would make every form on a
// phone jump. Only the box gets smaller.
const SIZE_CLASSES = {
  default: "h-8 px-2.5 py-1 text-base md:text-sm",
  lg: "h-9 px-3 py-2 text-base",
} as const;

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
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    />
  );
}

export { Input };
