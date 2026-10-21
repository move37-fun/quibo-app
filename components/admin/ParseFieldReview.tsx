"use client";

import { useState } from "react";
import {
  AdminTable as Table,
  AdminTableRow as TableRow,
} from "@/components/admin/AdminTable";
import {
  AdminTableHead,
  AdminTableHeader,
} from "@/components/admin/AdminTableHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TableBody, TableCell } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useTableSort } from "@/hooks/use-table-sort";
import type { ReviewableField } from "@/lib/ai/review-labels";

interface SavedLabel {
  field_path: string;
  correct_value: unknown;
  error_type: string;
  reviewed_at: string;
  reviewed_by: string;
}

const ERROR_TYPES = [
  { value: "confirmed", label: "AI value verified as correct" },
  { value: "transcription", label: "Transcription error" },
  { value: "omission", label: "Missing value" },
  { value: "direction", label: "Money direction" },
  { value: "date", label: "Date" },
  { value: "other", label: "Other" },
];

const display = (value: unknown) => (value === null ? "null" : String(value));

export function ParseFieldReview({
  sourceKind,
  sourceRowId,
  fields,
  labels,
}: {
  sourceKind: "bank_parse" | "card_parse" | "cis_parse";
  sourceRowId: string;
  fields: readonly ReviewableField[];
  labels: readonly SavedLabel[];
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReviewableField | null>(null);
  const [typedValue, setTypedValue] = useState("");
  const [setNull, setSetNull] = useState(false);
  const [errorType, setErrorType] = useState("confirmed");
  const [note, setNote] = useState("");
  const [locator, setLocator] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedLabel[]>([...labels]);
  const sorting = useTableSort(
    fields.filter((field) =>
      field.path.toLowerCase().includes(query.trim().toLowerCase()),
    ),
    {
      field: (field) => field.path,
    },
  );
  const shown = sorting.rows;
  const reviewed = new Map<string, SavedLabel>();
  for (const label of saved)
    if (!reviewed.has(label.field_path)) reviewed.set(label.field_path, label);

  function open(field: ReviewableField) {
    setSelected(field);
    setTypedValue(display(field.value));
    setSetNull(false);
    setErrorType("confirmed");
    setNote("");
    setLocator("");
    setError(null);
  }

  async function save() {
    if (!selected || note.trim().length < 10) return;
    let correctValue: string | number | boolean | null = typedValue;
    if (errorType === "confirmed") correctValue = selected.value;
    else if (setNull) correctValue = null;
    else if (
      typeof selected.value === "number" ||
      (selected.value === null && /(?:Pence|BasisPoints)$/.test(selected.path))
    ) {
      if (!/^-?\d+$/.test(typedValue)) {
        setError("Enter an exact whole number in the field’s stored unit.");
        return;
      }
      correctValue = Number(typedValue);
    } else if (typeof selected.value === "boolean") {
      correctValue = typedValue === "true";
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/ai-review/labels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceKind,
          sourceRowId,
          fieldPath: selected.path,
          correctValue,
          errorType,
          reviewNote: note.trim(),
          evidenceLocator: locator.trim(),
        }),
      });
      if (!res.ok) {
        setError(
          res.status === 409
            ? "The corrected value must differ from the extracted value."
            : "Couldn't save this review. Check the value and try again.",
        );
        return;
      }
      setSaved([
        {
          field_path: selected.path,
          correct_value: correctValue,
          error_type: errorType,
          reviewed_at: new Date().toISOString(),
          reviewed_by: "You",
        },
        ...saved,
      ]);
      setSelected(null);
    } catch {
      setError("Couldn't save this review. Check your connection.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4">
        <div>
          <h2 className="font-semibold">Extracted fields</h2>
          <p className="text-sm text-muted-foreground">
            Review labels are append-only. They never change the parsed
            statement or the customer’s return.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="field-filter">Find a field</Label>
          <Input
            id="field-filter"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="For example: transactions.4.moneyOutPence"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {shown.length} matching fields. Amount values are stored in pence.
        </p>
        <div
          data-slot="admin-table-frame"
          className="max-h-[36rem] overflow-auto rounded-lg border"
        >
          <Table columns={["field", "ai", "verified", "actions"]}>
            <AdminTableHeader>
              <TableRow>
                <AdminTableHead {...sorting.headerProps("field")}>
                  Field
                </AdminTableHead>
                <AdminTableHead>AI value</AdminTableHead>
                <AdminTableHead>Verified value</AdminTableHead>
                <AdminTableHead>
                  <span className="sr-only">Actions</span>
                </AdminTableHead>
              </TableRow>
            </AdminTableHeader>
            <TableBody>
              {shown.map((field) => (
                <TableRow key={field.path}>
                  <TableCell className="font-mono text-xs break-all">
                    {field.path}
                  </TableCell>
                  <TableCell className="break-all">
                    {display(field.value)}
                  </TableCell>
                  <TableCell className="break-all">
                    {reviewed.has(field.path)
                      ? `${display(reviewed.get(field.path)?.correct_value)}${reviewed.get(field.path)?.error_type === "confirmed" ? " (verified)" : ""}`
                      : "Not reviewed"}
                  </TableCell>
                  <TableCell>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => open(field)}
                    >
                      Review
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <Dialog
          open={selected !== null}
          onOpenChange={(open) => {
            if (!open && !saving) setSelected(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Verify {selected?.path}</DialogTitle>
              <DialogDescription>
                Compare this field with the original document. The label is for
                review and model evaluation only.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-sm">
                AI read: <strong>{display(selected?.value)}</strong>
              </p>
              <div className="space-y-2">
                <Label htmlFor="correct-value">
                  Correct value{" "}
                  {selected?.path.endsWith("Pence")
                    ? "(pence)"
                    : selected?.path.endsWith("BasisPoints")
                      ? "(basis points)"
                      : ""}
                </Label>
                <Input
                  id="correct-value"
                  value={typedValue}
                  onChange={(event) => setTypedValue(event.target.value)}
                  disabled={setNull || errorType === "confirmed"}
                />
              </div>
              <div className="flex items-center gap-2 text-sm">
                <Checkbox
                  id="field-unreadable"
                  checked={setNull}
                  onCheckedChange={(checked) => setSetNull(checked === true)}
                  disabled={errorType === "confirmed"}
                />
                <Label htmlFor="field-unreadable">
                  Field is unreadable or absent
                </Label>
              </div>
              <div className="space-y-2">
                <Label htmlFor="field-error-type">Error type</Label>
                <Select
                  value={errorType}
                  onValueChange={(value) => setErrorType(String(value))}
                  items={ERROR_TYPES}
                >
                  <SelectTrigger id="field-error-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ERROR_TYPES.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="evidence-locator">
                  Where on the document? (optional)
                </Label>
                <Input
                  id="evidence-locator"
                  value={locator}
                  onChange={(event) => setLocator(event.target.value)}
                  maxLength={120}
                  placeholder="Page 2, row 14"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="field-review-note">Why is this correct?</Label>
                <Textarea
                  id="field-review-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={500}
                  placeholder="Describe what you checked on the source document."
                />
                <p className="text-xs text-muted-foreground">
                  At least 10 characters. Avoid copying unnecessary personal
                  details.
                </p>
              </div>
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setSelected(null)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                onClick={() => void save()}
                disabled={saving || note.trim().length < 10}
              >
                Save verified value
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
