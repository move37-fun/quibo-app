"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatPence } from "@/lib/expense-form/copy";
import {
  categoryForReviewGroup,
  MAX_MANUAL_ITEM_PENCE,
  MAX_MANUAL_ITEMS,
  MAX_MANUAL_LABEL_LENGTH,
  MAX_MANUAL_TOTAL_PENCE,
  type ManualCostItem,
  manualCostMonthLabel,
  manualCostTotal,
  REVIEW_COST_GROUPS,
  type ReviewCostGroupId,
} from "@/lib/expense-form/manual-costs";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { CurrencyInput } from "./CurrencyInput";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function monthsForTaxYear(
  taxYear: string,
): readonly { value: string; label: string }[] {
  const start = Number(taxYear.slice(0, 4));
  return Array.from({ length: 12 }, (_, index) => {
    const month = ((index + 3) % 12) + 1;
    const year = start + (index >= 9 ? 1 : 0);
    return {
      value: `${year}-${String(month).padStart(2, "0")}`,
      label: `${MONTH_NAMES[month - 1]} ${year}`,
    };
  });
}

type SortColumn = "name" | "group" | "month" | "amount";

export interface ManualCostsControlProps {
  items: readonly ManualCostItem[];
  taxYear: string;
  manualVanEligible: boolean;
  onSave: (answer: AnswerDraft) => Promise<boolean>;
  onSaved?: (items: readonly ManualCostItem[]) => void;
  onJumpToManualCost?: (id: string) => void;
}

export function ManualCostsControl({
  items,
  taxYear,
  manualVanEligible,
  onSave,
  onSaved,
  onJumpToManualCost,
}: ManualCostsControlProps) {
  const months = monthsForTaxYear(taxYear);
  const [seededFor, setSeededFor] = useState(items);
  const [savedItems, setSavedItems] = useState(items);
  const hasSavedLocally = useRef(false);
  if (seededFor !== items) {
    setSeededFor(items);
    // A prior router.refresh may arrive after a newer local delete. The POST
    // has already confirmed the latest list, so older props cannot restore it.
    if (!hasSavedLocally.current) setSavedItems(items);
  }
  const [label, setLabel] = useState("");
  const [group, setGroup] = useState<ReviewCostGroupId>("tools_and_equipment");
  const [month, setMonth] = useState(months[0]?.value ?? "");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [sort, setSort] = useState<{
    column: SortColumn;
    direction: "asc" | "desc";
  }>({ column: "name", direction: "asc" });
  const hasStaleVanCosts =
    !manualVanEligible && savedItems.some((item) => item.group === "van");

  function newCostError(): string | null {
    const trimmed = label.trim();
    const pounds = Number(amount);
    if (!trimmed || trimmed.length > MAX_MANUAL_LABEL_LENGTH)
      return `Enter a description of up to ${MAX_MANUAL_LABEL_LENGTH} characters.`;
    if (!months.some((entry) => entry.value === month))
      return "Choose a month in this tax year.";
    if (group === "van" && !manualVanEligible)
      return "Answer the van questions before adding a van cost here.";
    if (
      !/^\d+(?:\.\d{1,2})?$/.test(amount) ||
      !Number.isFinite(pounds) ||
      pounds <= 0
    )
      return "Enter a work amount of more than zero, to the nearest penny.";
    const workPence = Math.round(pounds * 100);
    if (
      workPence > MAX_MANUAL_ITEM_PENCE ||
      savedItems.length >= MAX_MANUAL_ITEMS ||
      manualCostTotal(savedItems) + workPence > MAX_MANUAL_TOTAL_PENCE
    )
      return "This cost is above the amount or number we can save here.";
    return null;
  }

  const addError = newCostError();

  async function save(next: readonly ManualCostItem[]): Promise<boolean> {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const ok = await onSave({
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items: next,
      });
      if (!ok) {
        setError("We couldn't save that cost. Please try again.");
        return false;
      }
      hasSavedLocally.current = true;
      setSavedItems(next);
      onSaved?.(next);
      return true;
    } catch {
      setError("We couldn't save that cost. Please try again.");
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function add() {
    if (addError) {
      setError(addError);
      return;
    }
    const next: ManualCostItem = {
      id: crypto.randomUUID(),
      label: label.trim(),
      group,
      category: categoryForReviewGroup(group),
      month,
      workPence: Math.round(Number(amount) * 100),
    };
    if (await save([...savedItems, next])) {
      setLabel("");
      setAmount("");
    }
  }

  async function changeGroup(id: string, newGroup: ReviewCostGroupId) {
    await save(
      savedItems.map((item) =>
        item.id === id
          ? {
              ...item,
              group: newGroup,
              category: categoryForReviewGroup(newGroup),
            }
          : item,
      ),
    );
  }

  async function remove(id: string) {
    await save(savedItems.filter((item) => item.id !== id));
  }

  const groupItems = REVIEW_COST_GROUPS.filter(
    (entry) => entry.id !== "van" || manualVanEligible,
  ).map((entry) => ({ value: entry.id, label: entry.label }));
  const sorted = savedItems
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const value = (item: ManualCostItem) =>
        sort.column === "name"
          ? item.label.toLowerCase()
          : sort.column === "group"
            ? (REVIEW_COST_GROUPS.find(
                (entry) => entry.id === item.group,
              )?.label.toLowerCase() ?? "")
            : sort.column === "month"
              ? item.month
              : item.workPence;
      const av = value(a.item);
      const bv = value(b.item);
      const order =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv));
      return order === 0
        ? a.index - b.index
        : order * (sort.direction === "asc" ? 1 : -1);
    })
    .map(({ item }) => item);

  function sortBy(column: SortColumn) {
    setSort((current) => ({
      column,
      direction:
        current.column === column && current.direction === "asc"
          ? "desc"
          : "asc",
    }));
  }

  return (
    <div className="space-y-5">
      <p className="max-w-[66ch] text-sm text-muted-foreground">
        Add a work cost that is not in your statements, maybe you paid cash or
        used another account. Pick the group it belongs to and it will move into
        that list above.
      </p>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-1.5">
            <label htmlFor="manual-cost-name" className="text-sm font-medium">
              What was it?
            </label>
            <Input
              id="manual-cost-name"
              placeholder="Public liability insurance"
              value={label}
              maxLength={MAX_MANUAL_LABEL_LENGTH}
              onChange={(event) => setLabel(event.target.value)}
              disabled={saving || hasStaleVanCosts}
            />
          </div>
          <div className="space-y-1.5">
            <span id="manual-cost-group-label" className="text-sm font-medium">
              Which group?
            </span>
            <Select
              items={groupItems}
              value={group}
              onValueChange={(value) => setGroup(value as ReviewCostGroupId)}
              disabled={saving || hasStaleVanCosts}
            >
              <SelectTrigger
                aria-labelledby="manual-cost-group-label"
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {groupItems.map((entry) => (
                  <SelectItem key={entry.value} value={entry.value}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <span id="manual-cost-month-label" className="text-sm font-medium">
              When?
            </span>
            <Select
              items={months}
              value={month}
              onValueChange={(value) => setMonth(value ?? "")}
              disabled={saving || hasStaleVanCosts}
            >
              <SelectTrigger
                aria-labelledby="manual-cost-month-label"
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {months.map((entry) => (
                  <SelectItem key={entry.value} value={entry.value}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="manual-cost-amount" className="text-sm font-medium">
              How much?
            </label>
            <CurrencyInput
              id="manual-cost-amount"
              type="number"
              min="0.01"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              disabled={saving || hasStaleVanCosts}
            />
          </div>
        </div>
        <Button
          type="button"
          onClick={() => void add()}
          disabled={saving || hasStaleVanCosts || addError !== null}
        >
          Add cost
        </Button>
      </div>
      {hasStaleVanCosts ? (
        <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p>
            Your van answers have changed. Remove all added van costs together
            before changing any other costs. The other costs you added will
            stay.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() =>
              void save(savedItems.filter((item) => item.group !== "van"))
            }
          >
            Remove all added van costs
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {savedItems.length > 0 ? (
        <div className="space-y-2">
          <div className="flex flex-wrap justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-widest">
              Costs you have added
            </p>
            <p className="text-sm tabular-nums">
              {savedItems.length} {savedItems.length === 1 ? "cost" : "costs"} ·{" "}
              {formatPence(manualCostTotal(savedItems))}
            </p>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                {(
                  [
                    ["name", "What you added"],
                    ["group", "Which group"],
                    ["month", "When"],
                    ["amount", "How much"],
                  ] as const
                ).map(([column, title]) => (
                  <TableHead
                    key={column}
                    aria-sort={
                      sort.column === column
                        ? sort.direction === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => sortBy(column)}
                    >
                      {title}
                    </Button>
                  </TableHead>
                ))}
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <Button
                      type="button"
                      variant="link"
                      className="px-0"
                      onClick={() => onJumpToManualCost?.(item.id)}
                    >
                      {item.label}
                    </Button>
                  </TableCell>
                  <TableCell>
                    <Select
                      items={REVIEW_COST_GROUPS.map((entry) => ({
                        value: entry.id,
                        label: entry.label,
                      }))}
                      value={item.group}
                      onValueChange={(value) =>
                        void changeGroup(item.id, value as ReviewCostGroupId)
                      }
                      disabled={saving || hasStaleVanCosts}
                    >
                      <SelectTrigger
                        aria-label={`Which group ${item.label} belongs to`}
                        className="min-w-36"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {REVIEW_COST_GROUPS.map((entry) => (
                          <SelectItem
                            key={entry.id}
                            value={entry.id}
                            disabled={entry.id === "van" && !manualVanEligible}
                          >
                            {entry.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {manualCostMonthLabel(item.month)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatPence(item.workPence)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={saving || hasStaleVanCosts}
                      aria-label={`Delete ${item.label}`}
                      onClick={() => void remove(item.id)}
                    >
                      Delete
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </div>
  );
}
