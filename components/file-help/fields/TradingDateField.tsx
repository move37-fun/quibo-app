"use client";

import type { Control, FieldPath, FieldValues } from "react-hook-form";
import { DateField } from "@/components/forms/DateField";
import {
  SA103S_TAX_YEAR_END,
  SA103S_TAX_YEAR_START,
} from "@/config/hmrc-boxes";

/**
 * SA103S box 5 / box 6 date, shown only when its question was answered Yes.
 * `min`/`max` bound the picker to the tax year the question is about, so the common
 * mistake (a date from a different year) is hard to make before validation has to
 * catch it.
 *
 * Generic over the form's values rather than typed to PrepareReturnForm's schema:
 * that file imports this one, so a concrete type here would be an import cycle.
 */
function TradingDateField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
}: {
  control: Control<TFieldValues>;
  name: FieldPath<TFieldValues>;
  label: string;
}) {
  return (
    <DateField
      control={control}
      name={name}
      label={label}
      min={SA103S_TAX_YEAR_START}
      max={SA103S_TAX_YEAR_END}
    />
  );
}

export { TradingDateField };
