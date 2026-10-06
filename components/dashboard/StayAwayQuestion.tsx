"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

export function StayAwayQuestion({
  value,
  onSave,
}: {
  value: boolean | null;
  onSave: (value: boolean) => Promise<boolean>;
}) {
  const [chosen, setChosen] = useState<boolean | null>(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => setChosen(value), [value]);

  async function choose(next: boolean) {
    setChosen(next);
    setError(false);
    setSaving(true);
    try {
      if (!(await onSave(next))) {
        setError(true);
        setChosen(value);
      }
    } catch {
      setError(true);
      setChosen(value);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card data-slot="stay-away-question">
      <CardHeader>
        <CardTitle>Do you ever stay away for work?</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <RadioGroup
          aria-label="Do you ever stay away for work?"
          value={chosen === null ? null : chosen ? "yes" : "no"}
          onValueChange={(next) => void choose(next === "yes")}
          disabled={saving}
          className="flex flex-wrap gap-4"
        >
          <Field orientation="horizontal">
            <RadioGroupItem value="yes" id="stays-away-yes" />
            <FieldLabel htmlFor="stays-away-yes" className="font-normal">
              Yes
            </FieldLabel>
          </Field>
          <Field orientation="horizontal">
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
      </CardContent>
    </Card>
  );
}
