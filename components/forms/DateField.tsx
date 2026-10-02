"use client";

import { format } from "date-fns";
import type { Control, FieldPath, FieldValues } from "react-hook-form";
import { DatePicker } from "@/components/ui/date-picker";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

type DateFieldProps<TFieldValues extends FieldValues> = {
  control: Control<TFieldValues>;
  name: FieldPath<TFieldValues>;
  label: string;
  min?: string;
  max?: string;
};

/** A shadcn date picker bound to a string-valued react-hook-form field. */
export function DateField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  min,
  max,
}: DateFieldProps<TFieldValues>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <DatePicker {...field} aria-label={label} min={min} max={max} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** Keep the picker broad enough for every age accepted by both filing routes. */
export function DateOfBirthField<TFieldValues extends FieldValues>(
  props: Omit<DateFieldProps<TFieldValues>, "min" | "max">,
) {
  return (
    <DateField
      {...props}
      min="1900-01-01"
      max={format(new Date(), "yyyy-MM-dd")}
    />
  );
}
