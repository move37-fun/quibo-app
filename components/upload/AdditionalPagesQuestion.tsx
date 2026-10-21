"use client";

import { useId } from "react";
import { ContactForm } from "@/components/contact/ContactForm";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { RETURN_SCOPE_QUESTION } from "@/config/return-scope";
import type { CaseContactDetails } from "@/lib/contact/case-details";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

/** Post-payment scope check. Additional schedules go to support on this page. */
export function AdditionalPagesQuestion({
  value,
  onChange,
  ownership,
  savedContactDetails,
  disabled,
  loading,
  saving,
  error,
  onRetry,
}: {
  value: "yes" | "no" | null;
  onChange: (value: "yes" | "no") => void;
  ownership?: CaseOwnership;
  savedContactDetails?: CaseContactDetails | null;
  disabled?: boolean;
  loading?: boolean;
  saving?: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const id = useId();
  return (
    <section className="space-y-5" data-slot="additional-pages-question">
      <fieldset className="space-y-3" disabled={disabled}>
        <legend id={`${id}-label`} className="text-lg font-semibold">
          {RETURN_SCOPE_QUESTION.title}
        </legend>
        <p
          id={`${id}-description`}
          className="text-sm leading-relaxed text-muted-foreground"
        >
          {RETURN_SCOPE_QUESTION.description}
        </p>
        <RadioGroup
          className="flex flex-wrap items-center gap-x-4 gap-y-2"
          value={value}
          onValueChange={(next) => {
            if (next === "yes" || next === "no") onChange(next);
          }}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-description`}
          disabled={disabled}
        >
          {(["yes", "no"] as const).map((answer) => (
            <Field
              key={answer}
              orientation="horizontal"
              className="w-auto"
              data-disabled={disabled || undefined}
            >
              <RadioGroupItem
                id={`${id}-${answer}`}
                value={answer}
                disabled={disabled}
              />
              <FieldLabel htmlFor={`${id}-${answer}`} className="font-normal">
                {answer === "yes" ? "Yes" : "No"}
              </FieldLabel>
            </Field>
          ))}
        </RadioGroup>
      </fieldset>
      {loading || saving ? (
        <p role="status" className="text-sm text-muted-foreground">
          {saving ? "Saving your answer…" : "Loading your saved answer…"}
        </p>
      ) : error ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
          <Button type="button" variant="outline" onClick={onRetry}>
            Retry saving or loading my answer
          </Button>
        </div>
      ) : value !== null && onRetry ? (
        <p role="status" className="text-sm text-muted-foreground">
          Answer saved.
        </p>
      ) : null}
      {/* Keep a drafted message when an answer is corrected. */}
      <div hidden={value !== "yes"} className="space-y-5">
        <Alert>
          <AlertTitle>Your return needs additional pages</AlertTitle>
          <AlertDescription>
            These sections are not covered by this filing guide, so the guide is
            unavailable. Tell us how much extra income you earned before
            submitting anything to HMRC. Submitting without the additional pages
            can cause problems that are much harder to resolve afterwards. We
            will reply by email.
          </AlertDescription>
        </Alert>
        {value !== null && (
          <ContactForm
            key={ownership ? JSON.stringify(ownership) : "general"}
            entryPoint="return-additional-pages"
            framed={false}
            documentOwnership={ownership}
            active={value === "yes"}
            messageOnly
            initialSavedDetails={savedContactDetails}
          />
        )}
      </div>
    </section>
  );
}
