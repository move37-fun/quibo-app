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
              size="lg"
              // The first screen's single figure is deliberately larger than the rest
              // of the flow — it is the one number the whole estimate turns on. `lg`
              // is h-11/text-base; this is the one call site in the app that goes
              // beyond it, so it stays a className rather than becoming a fourth size
              // nobody else would use.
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
