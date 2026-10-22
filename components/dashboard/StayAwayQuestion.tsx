"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

export function StayAwayQuestion({
  value,
  onSave,
  embedded = false,
  onChosenChange,
}: {
  value: boolean | null;
  onSave: (value: boolean) => Promise<boolean>;
  embedded?: boolean;
  onChosenChange?: (value: boolean | null) => void;
}) {
  const [chosen, setChosen] = useState<boolean | null>(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => setChosen(value), [value]);

  async function choose(next: boolean) {
    setChosen(next);
    onChosenChange?.(next);
    setError(false);
    setSaving(true);
    try {
      if (!(await onSave(next))) {
        setError(true);
        setChosen(value);
        onChosenChange?.(value);
      }
    } catch {
      setError(true);
      setChosen(value);
      onChosenChange?.(value);
    } finally {
      setSaving(false);
    }
  }

  const content = (
    <>
      <p className="text-sm font-medium">Do you ever stay away for work?</p>
      <div className="mt-3 space-y-3">
        <RadioGroup
          aria-label="Do you ever stay away for work?"
          value={chosen === null ? null : chosen ? "yes" : "no"}
          onValueChange={(next) => void choose(next === "yes")}
          disabled={saving}
          className="flex flex-wrap items-center gap-x-4 gap-y-2"
        >
          <Field
            orientation="horizontal"
            className="w-auto"
            data-disabled={saving || undefined}
          >
            <RadioGroupItem value="yes" id="stays-away-yes" />
            <FieldLabel htmlFor="stays-away-yes" className="font-normal">
              Yes
            </FieldLabel>
          </Field>
          <Field
            orientation="horizontal"
            className="w-auto"
            data-disabled={saving || undefined}
          >
            <RadioGroupItem value="no" id="stays-away-no" />
            <FieldLabel htmlFor="stays-away-no" className="font-normal">
              No
            </FieldLabel>
          </Field>
        </RadioGroup>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            We couldn't save that answer. Please try again.
          </p>
        ) : null}
      </div>
    </>
  );
  return embedded ? (
    <div data-slot="stay-away-question">{content}</div>
  ) : (
    <Card data-slot="stay-away-question">
      <CardHeader>
        <CardTitle>Travel, accommodation & food</CardTitle>
      </CardHeader>
      <CardContent>{content}</CardContent>
    </Card>
  );
}
