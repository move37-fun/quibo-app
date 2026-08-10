"use client";

import type * as React from "react";
import type { Control, FieldPath, FieldValues } from "react-hook-form";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";

/**
 * The props react-hook-form's `field` owns. A caller must not be able to pass them —
 * they are spread last below and would be silently ignored, which is worse than a
 * compile error.
 */
type CallerInputProps = Omit<
  React.ComponentProps<typeof Input>,
  "name" | "value" | "onChange" | "onBlur" | "ref"
>;

/**
 * One labelled text input bound to react-hook-form, at the customer flow's `lg` size.
 *
 * The label is REQUIRED and always visible. Every field on this form used to be
 * placeholder-only with an `aria-label`: correct to a screen reader, and gone from the
 * screen the moment the customer types — which on a form asking for a UTR and a
 * National Insurance number is exactly when they need to know which box they are in.
 * A placeholder is now a format example ("e.g. AB123456C"), never the field's name.
 */
function TextField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  description,
  ...inputProps
}: {
  control: Control<TFieldValues>;
  name: FieldPath<TFieldValues>;
  label: string;
  /** Optional helper text under the control; wired to the input via aria-describedby. */
  description?: string;
} & CallerInputProps) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            {/* `size` first so a caller can override it; `field` last so its
                value/onChange/onBlur/ref always win. */}
            <Input size="lg" {...inputProps} {...field} />
          </FormControl>
          {description ? (
            <FormDescription>{description}</FormDescription>
          ) : null}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export { TextField };
