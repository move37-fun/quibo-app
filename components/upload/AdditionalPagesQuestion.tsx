"use client";

import { useId } from "react";
import { ContactForm } from "@/components/contact/ContactForm";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  SegmentedRadio,
  SegmentedRadioItem,
} from "@/components/ui/segmented-radio";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

/** Post-payment scope check. Additional schedules go to support on this page. */
export function AdditionalPagesQuestion({
  value,
  onChange,
  ownership,
  disabled,
}: {
  value: "yes" | "no" | null;
  onChange: (value: "yes" | "no") => void;
  ownership?: CaseOwnership;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <section className="space-y-5" data-slot="additional-pages-question">
      <fieldset className="space-y-3" disabled={disabled}>
        <legend id={`${id}-label`} className="text-lg font-semibold">
          Do any of these apply to you?
        </legend>
        <p
          id={`${id}-description`}
          className="text-sm leading-relaxed text-muted-foreground"
        >
          Select Yes if you had a PAYE job alongside your CIS work, a
          partnership, rental income, foreign income, a trust, capital gains, or
          time living abroad during this tax year. Otherwise, select No.
        </p>
        <SegmentedRadio
          value={value}
          onValueChange={(next) => {
            if (next === "yes" || next === "no") onChange(next);
          }}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-description`}
          disabled={disabled}
        >
          <SegmentedRadioItem value="yes">Yes</SegmentedRadioItem>
          <SegmentedRadioItem value="no">No</SegmentedRadioItem>
        </SegmentedRadio>
      </fieldset>
      {/* Keep a drafted message and selected files when an answer is corrected. */}
      <div hidden={value !== "yes"} className="space-y-5">
        <Alert>
          <AlertTitle>Your return needs additional pages</AlertTitle>
          <AlertDescription>
            These sections are not covered by this filing table, so the table is
            unavailable. Please contact us using the form below
            {ownership ? " and attach your supporting documents" : ""} before
            submitting anything to HMRC. Submitting without the additional pages
            can cause problems that are much harder to resolve afterwards. We
            will reply by email.
          </AlertDescription>
        </Alert>
        {value !== null && (
          <ContactForm
            entryPoint="return-additional-pages"
            framed={false}
            documentOwnership={ownership}
          />
        )}
      </div>
    </section>
  );
}
