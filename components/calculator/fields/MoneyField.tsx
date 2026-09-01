"use client";

import type { Control } from "react-hook-form";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import type { InputValues } from "@/lib/calculator/input-schema";
import { cn } from "@/lib/utils";

/**
 * One money input on the calculator's first screen, bound to react-hook-form.
 *
 * The value stays a STRING all the way through — people type "42,000" and "£8,400" —
 * and `inputSchema` validates it via `parseMoney`. Nothing here parses.
 *
 * Label and hint each get their own slot — `FormLabel` and `FormDescription`, which are
 * `FieldLabel`/`FieldDescription` underneath. They used to share one `<label>` as two
 * `items-baseline justify-between` spans, which set the hint competing with the label
 * across the field's full width instead of reading as a note beneath it; the hints have
 * since grown to full sentences ("used only to work out the labour your CIS was charged
 * on"), which that row could never have held.
 */
function MoneyField({
  control,
  name,
  label,
  hint,
  placeholder,
  itemClassName,
  inputClassName,
  autoFocus,
  scale = "lg",
}: {
  control: Control<InputValues>;
  name: keyof InputValues;
  label: string;
  hint?: string;
  placeholder: string;
  itemClassName?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  /** `lg` is the flow default; `hero` is the single first-screen figure. */
  scale?: "lg" | "hero";
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={itemClassName}>
          <FormLabel className="font-semibold">{label}</FormLabel>
          {hint && <FormDescription>{hint}</FormDescription>}
          <FormControl>
            <Input
              inputMode="decimal"
              autoFocus={autoFocus}
              placeholder={placeholder}
              // ⚠️ THE ONE REMAINING HEIGHT OVERRIDE IN THE APP, and a deliberate one.
              // The calculator's first screen is a single figure — the one number the
              // whole estimate turns on — so it is set larger than the stock control.
              // Everything else went to stock h-8 on 1 Sep 2026; this stayed because
              // shrinking the hero input is a conversion decision, not a consistency
              // one. It is a className rather than a size variant precisely because
              // exactly one call site wants it.
              className={cn(scale === "hero" && "h-12 text-lg", inputClassName)}
              {...field}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export { MoneyField };
