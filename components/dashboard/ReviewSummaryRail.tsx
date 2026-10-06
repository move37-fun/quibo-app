"use client";

import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { formatPence } from "@/lib/expense-form/copy";
import {
  REVIEW_COST_GROUPS,
  type ReviewCostGroupId,
} from "@/lib/expense-form/manual-costs";
import type { ReviewGroupSummary } from "@/lib/expense-form/review-group-summary";
import type { ReviewGroup } from "@/lib/expense-form/review-groups";
import type {
  ReviewBand,
  ReviewTotals,
} from "@/lib/expense-form/review-totals";

const BAND_STYLE: Record<ReviewBand["id"], string> = {
  counted: "bg-primary",
  waiting: "bg-chart-2",
  left_out: "bg-chart-3",
};

function BandPopover({ band }: { band: ReviewBand }) {
  const [open, setOpen] = useState(false);
  const suppressReturnedFocus = useRef(false);
  const pointerFocus = useRef(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) suppressReturnedFocus.current = true;
        setOpen(next);
      }}
    >
      <PopoverTrigger
        render={<button type="button" />}
        className="hover:bg-muted/60 focus-visible:ring-ring flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2"
        aria-label={`${band.label}, ${formatPence(band.pence)}. Show breakdown`}
        onFocus={() => {
          // A pointer click focuses before Base UI handles the click. Let the
          // trigger handle that click; keyboard focus still opens the detail.
          if (!suppressReturnedFocus.current && !pointerFocus.current)
            setOpen(true);
        }}
        onBlur={() => {
          suppressReturnedFocus.current = false;
        }}
        onPointerDownCapture={() => {
          pointerFocus.current = true;
        }}
        onPointerUpCapture={() => {
          pointerFocus.current = false;
        }}
        onPointerCancelCapture={() => {
          pointerFocus.current = false;
        }}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className={`size-3 shrink-0 rounded-[3px] ${BAND_STYLE[band.id]}`}
          />
          <span>{band.label}</span>
        </span>
        <strong className="shrink-0 tabular-nums">
          {formatPence(band.pence)}
        </strong>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        className="max-h-[min(24rem,70vh)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto p-4"
      >
        <p className="font-semibold">
          {band.label}: {formatPence(band.pence)}
        </p>
        {band.rows.length ? (
          <div className="mt-3 space-y-3 text-sm">
            {REVIEW_COST_GROUPS.filter((group) =>
              band.rows.some((row) => row.groupId === group.id),
            ).map((group) => (
              <div key={group.id}>
                <p className="text-muted-foreground font-medium">
                  {group.label}
                </p>
                {band.rows
                  .filter((row) => row.groupId === group.id)
                  .map((row) => (
                    <p
                      key={row.merchantId}
                      className="flex justify-between gap-3 py-0.5"
                    >
                      <span>
                        {row.label}
                        {row.paymentCount ? (
                          <span className="text-muted-foreground block text-xs">
                            {row.paymentCount}{" "}
                            {row.paymentCount === 1 ? "payment" : "payments"}
                          </span>
                        ) : null}
                        {row.unquantified ? (
                          <span className="text-muted-foreground block text-xs">
                            Deduction still to be confirmed
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatPence(row.pence)}
                      </span>
                    </p>
                  ))}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground mt-3 text-sm">
            Nothing in this part yet.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

export interface ReviewSummaryRailProps {
  totals: ReviewTotals;
  groups: readonly ReviewGroup[];
  groupSummaries: readonly ReviewGroupSummary[];
  onConfirm: () => void;
  onJumpToGroup: (id: ReviewCostGroupId) => void;
  showConfirmed?: boolean;
  outstandingCount?: number;
  runnerQuestionCount?: number;
  costQuestionCount?: number;
  blockedReason?: string;
  hasRequiredActions?: boolean;
  vanPurchasePence?: number;
}

export function ReviewSummaryRail({
  totals,
  groups,
  groupSummaries,
  onConfirm,
  onJumpToGroup,
  showConfirmed = false,
  outstandingCount = 0,
  runnerQuestionCount = 0,
  costQuestionCount = 0,
  blockedReason,
  hasRequiredActions = false,
  vanPurchasePence = 0,
}: ReviewSummaryRailProps) {
  const hasMissingAnswers =
    hasRequiredActions ||
    outstandingCount > 0 ||
    runnerQuestionCount > 0 ||
    costQuestionCount > 0;
  const cannotContinue = hasMissingAnswers || Boolean(blockedReason);
  return (
    <aside
      className="space-y-4 lg:sticky lg:top-28 lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto lg:pb-4 lg:[scrollbar-width:none] lg:[&::-webkit-scrollbar]:hidden"
      aria-label="Your work costs summary"
    >
      <div className="border-border bg-card rounded-2xl border p-5">
        <p className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
          Counted for work
        </p>
        <p className="mt-2 text-3xl font-bold tabular-nums">
          {formatPence(totals.countedPence)}
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          Confirmed costs and allowances; only confirmed amounts reach your tax
          figure.
        </p>
        {vanPurchasePence > 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">
            Includes {formatPence(vanPurchasePence)} for your van bought
            outright, after its work-use share.
          </p>
        ) : null}
        <div className="border-border mt-5 flex items-baseline justify-between gap-3 border-t pt-4">
          <p className="text-sm font-semibold">Cost breakdown</p>
          <p className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {formatPence(totals.foundPence)} found
          </p>
        </div>
        <div className="mt-3 space-y-0.5">
          {totals.bands.map((band) => (
            <BandPopover key={band.id} band={band} />
          ))}
        </div>
        {totals.unquantifiedHoldCount > 0 ? (
          <p className="text-muted-foreground mt-2 text-xs">
            {totals.unquantifiedHoldCount} waiting{" "}
            {totals.unquantifiedHoldCount === 1 ? "cost has" : "costs have"} no
            confirmed deduction yet.
          </p>
        ) : null}
        <div className="border-border mt-4 border-t pt-4 text-sm">
          <p className="flex justify-between">
            <span>Merchants sorted</span>
            <strong>
              {totals.sortedCount} of {totals.totalCount}
            </strong>
          </p>
          <div
            className="bg-muted mt-2 h-1.5 overflow-hidden rounded-full"
            aria-hidden
          >
            <div
              className="bg-primary h-full"
              style={{
                width: `${totals.totalCount ? (totals.sortedCount / totals.totalCount) * 100 : 0}%`,
              }}
            />
          </div>
        </div>
        <Button
          className="mt-5 w-full"
          size="lg"
          disabled={cannotContinue}
          onClick={onConfirm}
        >
          Confirm answers
        </Button>
        {cannotContinue ? (
          <p role="status" className="mt-2 text-sm">
            {outstandingCount > 0
              ? `${outstandingCount} ${outstandingCount === 1 ? "merchant still needs" : "merchants still need"} an answer.`
              : ""}
            {costQuestionCount > 0
              ? ` ${costQuestionCount} ${costQuestionCount === 1 ? "question in the cost groups still needs" : "questions in the cost groups still need"} an answer.`
              : ""}
            {runnerQuestionCount > 0
              ? ` ${runnerQuestionCount} more ${runnerQuestionCount === 1 ? "question is" : "questions are"} below the cost groups.`
              : ""}
            {blockedReason ? ` ${blockedReason}` : ""}
          </p>
        ) : showConfirmed ? (
          <p role="status" className="mt-2 text-sm">
            Everything is sorted. Only confirmed work costs are included.
          </p>
        ) : null}
      </div>
      <nav
        className="border-border bg-card rounded-2xl border p-5"
        aria-label="Jump to a category"
      >
        <p className="text-xs font-semibold uppercase tracking-widest">
          Your cost groups
        </p>
        <ul className="mt-4 space-y-1">
          {groups.map((group) => {
            const summary = groupSummaries.find((item) => item.id === group.id);
            const waiting = group.cards.filter(
              (card) => card.status === "needs_answer",
            ).length;
            return (
              <li key={group.id}>
                <a
                  href={`#review-${group.id}`}
                  onClick={(event) => {
                    event.preventDefault();
                    onJumpToGroup(group.id);
                  }}
                  className="hover:bg-muted flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className={`grid size-6 shrink-0 place-items-center rounded-full text-xs ${waiting ? "bg-primary/30 text-foreground" : "bg-success/20 text-foreground"}`}
                  >
                    {waiting || (
                      <Check aria-hidden className="size-3.5" strokeWidth={3} />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium">{group.title}</span>
                    <span className="text-muted-foreground block text-xs">
                      {summary
                        ? `${formatPence(summary.countedPence)} counted of ${formatPence(summary.foundPence)} found${summary.countedPercentLabel ? ` · ${summary.countedPercentLabel}` : ""}`
                        : "Cost total unavailable"}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
