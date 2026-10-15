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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import type { InputValues } from "@/lib/calculator/input-schema";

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
  currencyPrefix = false,
}: {
  control: Control<InputValues>;
  name: keyof InputValues;
  label: string;
  hint?: string;
  placeholder: string;
  itemClassName?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  currencyPrefix?: boolean;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={itemClassName}>
          <FormLabel className="font-semibold">{label}</FormLabel>
          {hint && <FormDescription>{hint}</FormDescription>}
          {currencyPrefix ? (
            <InputGroup>
              <InputGroupAddon aria-hidden>
                <InputGroupText>£</InputGroupText>
              </InputGroupAddon>
              <FormControl>
                <InputGroupInput
                  inputMode="decimal"
                  autoFocus={autoFocus}
                  placeholder={placeholder}
                  className={inputClassName}
                  {...field}
                />
              </FormControl>
            </InputGroup>
          ) : (
            <FormControl>
              <Input
                inputMode="decimal"
                autoFocus={autoFocus}
                placeholder={placeholder}
                // NO HEIGHT OVERRIDE. The calculator's first screen used to set the
                // single hero figure to `h-12 text-lg` through a `scale="hero"` prop —
                // the last one left in the app after the rest went stock on 1 Sep 2026,
                // and removed the same day. Every money field is now the stock Input.
                //
                // The prop went with it rather than being left accepting a value it no
                // longer acts on: `scale` existed solely to produce that className, so
                // keeping it would have been a knob wired to nothing, which reads as a
                // sizing option and silently is not.
                className={inputClassName}
                {...field}
              />
            </FormControl>
          )}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export { MoneyField };
