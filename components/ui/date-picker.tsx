"use client";

/**
 * Single-date picker (Popover + Button + Calendar) — the shadcn date-picker pattern,
 * styled to match the app's form inputs (default Button trigger, muted placeholder).
 *
 * CONTRACT: `value` in and out is an ISO "yyyy-MM-dd" STRING, never a Date. This lets it
 * drop straight into a react-hook-form field whose schema is z.string() — field.value /
 * field.onChange pass through unchanged. Empty/cleared === "" (maps to undefined upstream).
 * We parse with date-fns parseISO for the Calendar's `selected`, and format the picked
 * Date back with format(d, "yyyy-MM-dd").
 */

import { format, parseISO } from "date-fns";
import { enGB } from "date-fns/locale";
import { CalendarIcon } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type DatePickerProps = Omit<
  React.ComponentProps<"button">,
  "value" | "onChange" | "type" | "children"
> & {
  /** ISO "yyyy-MM-dd" string, or "" when unset. */
  value?: string;
  /** Emits an ISO "yyyy-MM-dd" string, or "" when cleared. */
  onChange: (value: string) => void;
  /** Optional ISO "yyyy-MM-dd" bounds; days outside are disabled in the calendar. */
  min?: string;
  max?: string;
  captionLayout?: React.ComponentProps<typeof Calendar>["captionLayout"];
  placeholder?: string;
};

export function DatePicker({
  value,
  onChange,
  min,
  max,
  captionLayout = "dropdown",
  placeholder = "Pick a date",
  ...triggerProps
}: DatePickerProps) {
  const [open, setOpen] = React.useState(false);

  const selected = value ? parseISO(value) : undefined;
  const minDate = min ? parseISO(min) : undefined;
  const maxDate = max ? parseISO(max) : undefined;

  // Only build a `disabled` matcher when bounds are supplied, so with none the
  // calendar behaves exactly like the old native input (no constraints).
  const disabledMatcher = [
    ...(minDate ? [{ before: minDate }] : []),
    ...(maxDate ? [{ after: maxDate }] : []),
  ];

  // The year dropdown needs a range to populate. Use the supplied bounds when
  // present, otherwise a sensible default window (20 years back → next year)
  // that covers realistic dates without an unwieldy 100+ item list.
  const currentYear = new Date().getFullYear();
  const startMonth = minDate ?? new Date(currentYear - 20, 0);
  const endMonth = maxDate ?? new Date(currentYear + 1, 11);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            {...triggerProps}
            type="button"
            variant="outline"
            // Height comes from the Button's STOCK DEFAULT, not a hard-coded one.
            // This carried `h-11`, which matched Input's own h-11 by coincidence
            // rather than by contract, so the two drifted apart the moment either
            // moved. `rounded-md` went with it: it fought the Button's `rounded-lg`
            // for no stated reason, and this sits in a row with Inputs that use it.
            className={cn(
              "w-full justify-start text-left font-normal",
              !selected && "text-muted-foreground",
              triggerProps.className,
            )}
          />
        }
      >
        <CalendarIcon className="mr-2 size-4 shrink-0" />
        {selected ? (
          format(selected, "d MMM yyyy", { locale: enGB })
        ) : (
          <span>{placeholder}</span>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          locale={enGB}
          captionLayout={captionLayout}
          startMonth={startMonth}
          endMonth={endMonth}
          selected={selected}
          defaultMonth={selected}
          disabled={disabledMatcher.length ? disabledMatcher : undefined}
          onSelect={(d) => {
            onChange(d ? format(d, "yyyy-MM-dd") : "");
            setOpen(false);
          }}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}
