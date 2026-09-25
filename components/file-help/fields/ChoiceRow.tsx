"use client";

import type { Control, FieldPath, FieldValues } from "react-hook-form";
import {
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "@/components/ui/form";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

/**
 * The sentinel for "not answered yet". Must stay distinguishable from a real answer:
 * a question defaulted to "no" is a statement the customer never made on a return they
 * sign. Defined once here (not mirrored) and imported by PrepareReturnForm's
 * defaultValues/superRefine/answered-counter — a second copy could drift and silently
 * miscount a cleared question as answered.
 */
export const CHOICE_UNANSWERED = "";

export const YES_NO_OPTIONS = [
  // No first, matching the order the printed form reads and the answer most
  // subcontractors give — but nothing is pre-selected either way.
  { value: "no", label: "No" },
  { value: "yes", label: "Yes" },
] as const;

/**
 * One question rendered as a row: the question on the left, a radio group on the
 * right, separated from its neighbours by a hairline. Below `sm` the control drops
 * beneath the question and goes full width.
 *
 * There is deliberately no FormLabel. FormLabel sets htmlFor to the id FormControl puts
 * on the control, and the control here is a <div role="radiogroup"> — not a labelable
 * element. The group's aria-label carries the accessible name instead.
 */
function ChoiceRow<TFieldValues extends FieldValues>({
  control,
  name,
  question,
  hint,
  options = YES_NO_OPTIONS,
}: {
  control: Control<TFieldValues>;
  name: FieldPath<TFieldValues>;
  question: string;
  /**
   * Optional plain-English gloss under the question. Secondary text only — it
   * never replaces `question`, which on the TR2 rows is HMRC's own printed
   * heading and is what the subbie matches against the form in their hand.
   *
   * Deliberately NOT part of the group's accessible name: the name has to stay
   * the question, or a screen reader announces a paragraph before every answer.
   */
  hint?: string | null;
  options?: readonly { value: string; label: string }[];
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        // `sm:*:w-auto` is load-bearing: Field's default vertical orientation sets
        // `*:w-full` on every child, which would stretch the radio group across
        // the row and make `justify-between` a no-op. Field also ships a `responsive`
        // orientation, but its breakpoints are container queries scoped to
        // `@container/field-group`, so it only works inside a FieldGroup — a viewport
        // breakpoint matches the rest of this app.
        <FormItem className="gap-3 border-b border-border py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:*:w-auto">
          <div className="flex flex-col gap-1 sm:flex-1">
            <span className="text-sm">{question}</span>
            {hint && (
              <span
                data-slot="choice-hint"
                className="text-sm text-muted-foreground"
              >
                {hint}
              </span>
            )}
            <FormMessage />
          </div>
          <FormControl>
            <RadioGroup
              // Registered with react-hook-form so `setFocus`/`shouldFocusError` can
              // reach this question — an unanswered one is the single most likely
              // reason a submit fails on this form, and without a ref focus could
              // never land on it.
              //
              // RHF calls `.focus()` on whatever it is handed. Handing it the group
              // itself does nothing: the group is a <div role="radiogroup"> with no
              // tabIndex, so it is not focusable. This hands over a shim that focuses
              // the first radio instead — a <button>, so focusable regardless — which
              // is where the arrow keys work and what a screen reader announces as
              // "1 of 2" together with the group's name.
              ref={(node: HTMLDivElement | null) => {
                field.ref(
                  node
                    ? {
                        focus: () =>
                          node
                            .querySelector<HTMLElement>('[role="radio"]')
                            ?.focus(),
                      }
                    : null,
                );
              }}
              aria-label={question}
              // The ARIA attribute, not Base UI's `required` prop: RadioRoot forwards a
              // group's `required` onto each visually-hidden (not display:none) native
              // <input type="radio" required>, which still takes part in constraint
              // validation. This form has no noValidate, so the browser would run its
              // own validation before the submit event and block react-hook-form's
              // handler behind an invisible bubble — the form would silently do nothing
              // on click. aria-required announces the obligation with none of that.
              aria-required="true"
              className="flex flex-wrap items-center gap-x-4 gap-y-2"
              value={field.value || null}
              // Base UI clears to null; the schema works in strings, so map it back.
              onValueChange={(value) =>
                field.onChange(value ?? CHOICE_UNANSWERED)
              }
            >
              {options.map((option) => {
                const optionId = `${String(name)}-${option.value}`;
                return (
                  <div key={option.value} className="flex items-center gap-2">
                    <RadioGroupItem id={optionId} value={option.value} />
                    <Label htmlFor={optionId}>{option.label}</Label>
                  </div>
                );
              })}
            </RadioGroup>
          </FormControl>
        </FormItem>
      )}
    />
  );
}

export { ChoiceRow };
