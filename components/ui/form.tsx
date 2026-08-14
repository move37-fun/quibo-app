"use client";

import { useRender } from "@base-ui/react/use-render";
import * as React from "react";
import {
  Controller,
  type ControllerProps,
  type FieldPath,
  type FieldValues,
  FormProvider,
  useFormContext,
  useFormState,
} from "react-hook-form";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { cn } from "@/lib/utils";

const Form = FormProvider;

type FormFieldContextValue<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
> = {
  name: TName;
};

const FormFieldContext = React.createContext<FormFieldContextValue>(
  {} as FormFieldContextValue,
);

function FormField<
  TFieldValues extends FieldValues = FieldValues,
  TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>,
>({ ...props }: ControllerProps<TFieldValues, TName>) {
  return (
    <FormFieldContext.Provider value={{ name: props.name }}>
      <Controller {...props} />
    </FormFieldContext.Provider>
  );
}

function useFormField() {
  const fieldContext = React.useContext(FormFieldContext);
  const itemContext = React.useContext(FormItemContext);
  const { getFieldState } = useFormContext();
  const formState = useFormState({ name: fieldContext.name });
  const fieldState = getFieldState(fieldContext.name, formState);

  if (!fieldContext) {
    throw new Error("useFormField should be used within <FormField>");
  }

  const { id } = itemContext;

  return {
    id,
    name: fieldContext.name,
    formItemId: `${id}-form-item`,
    formDescriptionId: `${id}-form-item-description`,
    formMessageId: `${id}-form-item-message`,
    ...fieldState,
  };
}

type FormItemContextValue = {
  id: string;
};

const FormItemContext = React.createContext<FormItemContextValue>(
  {} as FormItemContextValue,
);

/**
 * One field's layout. Delegates to the registry's Field so label, description and error
 * rhythm is defined in one place rather than restated per screen.
 */
function FormItem({ className, ...props }: React.ComponentProps<typeof Field>) {
  const id = React.useId();

  return (
    <FormItemContext.Provider value={{ id }}>
      <Field data-slot="form-item" className={className} {...props} />
    </FormItemContext.Provider>
  );
}

function FormLabel({
  className,
  ...props
}: React.ComponentProps<typeof FieldLabel>) {
  const { error, formItemId } = useFormField();

  return (
    <FieldLabel
      data-slot="form-label"
      data-error={!!error}
      className={cn("data-[error=true]:text-destructive", className)}
      htmlFor={formItemId}
      {...props}
    />
  );
}

/**
 * Applies a field's accessibility wiring to whatever single element it wraps. Built on
 * Base UI's useRender rather than Radix's Slot: same prop-merging behaviour (handlers
 * merged, className joined, other props overwritten), one fewer UI library in the tree.
 */
function FormControl({
  children,
  ...props
}: { children: React.ReactElement } & React.HTMLAttributes<HTMLElement>) {
  const { error, formItemId, formDescriptionId, formMessageId } =
    useFormField();

  // useRender's `render` prop defaults to a bare 'div' when it can't evaluate `children`
  // as an element (see @base-ui/react/use-render/useRender.mjs: `defaultTagName ?? 'div'`).
  // Radix's Slot instead threw or returned undefined (a loud React "nothing was returned
  // from render" crash) — this guard restores that loud failure. Without it, a bad caller
  // renders a silent, meaningless empty <div id=… aria-describedby=… aria-invalid=…> with
  // no visible symptom, which is exactly the "looks fine, is wrong" failure shape this repo
  // has repeatedly been bitten by. The `{ children: React.ReactElement }` prop type is the
  // first line of defence (catches this at compile time for typed callers); this is the
  // second, for anything that reaches here at runtime regardless.
  if (!React.isValidElement(children)) {
    throw new Error(
      "FormControl requires a single valid React element child, got: " +
        String(children),
    );
  }

  return useRender({
    render: children,
    props: {
      "data-slot": "form-control",
      id: formItemId,
      "aria-describedby": !error
        ? `${formDescriptionId}`
        : `${formDescriptionId} ${formMessageId}`,
      "aria-invalid": !!error,
      ...props,
    },
  });
}

function FormDescription({
  className,
  ...props
}: React.ComponentProps<typeof FieldDescription>) {
  const { formDescriptionId } = useFormField();

  return (
    <FieldDescription
      data-slot="form-description"
      id={formDescriptionId}
      className={className}
      {...props}
    />
  );
}

/**
 * One field's validation message. Deliberately NOT a live region.
 *
 * This used to delegate to the registry's `FieldError`, which renders `role="alert"` —
 * so every validation message in the app was assertive, and a blank submit of the TR2
 * form inserted roughly 19 of them at once (9 TR2 questions + 2 trading-period + 8 text
 * fields). A screen reader either interrupts itself over that repeatedly or drops most
 * of it, and the subbie learns nothing actionable about a form they have to complete
 * correctly for a legal filing.
 *
 * The single live region is now `components/forms/FormErrorSummary.tsx`. This stays
 * passive text, wired to its control through `aria-describedby` (see `FormControl`),
 * which is what makes it discoverable when focus reaches the field — and what satisfies
 * WCAG 3.3.1. `FieldError` itself keeps its role and is still used directly for server
 * errors, where a single announcement is exactly right.
 */
function FormMessage({ className, ...props }: React.ComponentProps<"p">) {
  const { error, formMessageId } = useFormField();
  const body = error ? String(error?.message ?? "") : props.children;

  if (!body) {
    return null;
  }

  return (
    // The id is explicit and load-bearing: FormControl's aria-describedby points at it.
    <p
      data-slot="form-message"
      id={formMessageId}
      className={cn("text-sm font-normal text-destructive", className)}
      {...props}
    >
      {body}
    </p>
  );
}

export {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  useFormField,
};
