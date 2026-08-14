"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";

import { cn } from "@/lib/utils";

/**
 * A radio group drawn as a segmented control: options sit side by side in one bordered
 * track and the selected one fills with the brand colour.
 *
 * Built on Radio rather than ToggleGroup on purpose. A toggle group announces "pressed"
 * instead of "selected, 1 of 2" and carries no required/invalid semantics — wrong for
 * the mandatory either/or questions on a tax return, where the paper form prints
 * "you must put 'X' in one box".
 *
 * Pass `value={null}` for "nothing chosen yet". There is no default: a pre-selected
 * option would state something the customer never said.
 */
function SegmentedRadio({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      data-slot="segmented-radio"
      className={cn(
        "inline-flex w-full items-stretch gap-1 rounded-lg border border-input bg-muted/40 p-1 transition-colors sm:w-auto",
        "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
        className,
      )}
      {...props}
    />
  );
}

/** One segment. `value` identifies it within the group. */
function SegmentedRadioItem({
  className,
  children,
  ...props
}: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      data-slot="segmented-radio-item"
      className={cn(
        // Unselected text is full-strength `text-foreground`, not the `text-muted-foreground`
        // a reader might expect here: on this control's `bg-muted/40` track,
        // text-muted-foreground computes to ~4.25:1, below the WCAG AA 4.5:1 threshold for
        // 14px text. Selected vs. unselected is signalled by the `data-checked:bg-primary`
        // fill, not by text weight/colour, so both segments can be full-contrast.
        "flex h-9 flex-1 cursor-default items-center justify-center rounded-[min(var(--radius-md),10px)] px-4 text-sm font-medium text-foreground transition-colors outline-none select-none",
        "hover:bg-card",
        "focus-visible:ring-3 focus-visible:ring-ring/50",
        "data-checked:bg-primary data-checked:text-primary-foreground data-checked:shadow-sm",
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        "sm:min-w-20 sm:flex-none",
        className,
      )}
      {...props}
    >
      {children}
    </RadioPrimitive.Root>
  );
}

export { SegmentedRadio, SegmentedRadioItem };
