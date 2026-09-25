"use client";

/** Shared category choices and SelectItems for customer category pickers. */
import { SelectItem } from "@/components/ui/select";
import {
  NOT_BUSINESS,
  TRANSACTION_CATEGORIES,
} from "@/lib/expense-form/transaction-categories";

export function categorySelectItems(notBusinessLabel: string) {
  return [
    ...TRANSACTION_CATEGORIES.map((category) => ({
      value: category.id,
      label: category.label,
    })),
    { value: NOT_BUSINESS, label: notBusinessLabel },
  ];
}

export function CategoryOptions({
  notBusinessLabel,
}: {
  notBusinessLabel: string;
}) {
  return categorySelectItems(notBusinessLabel).map((item) => (
    <SelectItem key={item.value} value={item.value}>
      {item.label}
    </SelectItem>
  ));
}
