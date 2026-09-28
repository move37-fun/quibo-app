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
import type { ReviewGroup } from "@/lib/expense-form/review-groups";
import type {
  ReviewBand,
  ReviewTotals,
} from "@/lib/expense-form/review-totals";

const BAND_STYLE: Record<ReviewBand["id"], string> = {
  counted: "bg-primary",
  waiting: "bg-chart-2",
  left_out: "bg-muted-foreground/35",
};

function BandPopover({
  band,
  style,
  className = "",
}: {
  band: ReviewBand;
  style?: React.CSSProperties;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const suppressReturnedFocus = useRef(false);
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
        className={`${className} focus-visible:ring-ring rounded-sm focus-visible:outline-none focus-visible:ring-2`}
        style={style}
        aria-label={`${band.label}, ${formatPence(band.pence)}. Show breakdown`}
        onFocus={() => {
          if (!suppressReturnedFocus.current) setOpen(true);
        }}
        onBlur={() => {
          suppressReturnedFocus.current = false;
        }}
        onMouseEnter={() => {
          suppressReturnedFocus.current = false;
          setOpen(true);
        }}
        onMouseDownCapture={() => setOpen(false)}
      >
        {className.includes("band-line") ? (
          <>
            <span className="flex items-center gap-2">
              <span
                className={`size-2.5 rounded-full ${BAND_STYLE[band.id]}`}
              />
              {band.label}
            </span>
            <strong className="tabular-nums">{formatPence(band.pence)}</strong>
          </>
        ) : null}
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
  onConfirm: () => void;
  onJumpToGroup: (id: ReviewCostGroupId) => void;
  showConfirmed?: boolean;
  outstandingCount?: number;
  runnerQuestionCount?: number;
  vanPurchasePence?: number;
}

export function ReviewSummaryRail({
  totals,
  groups,
  onConfirm,
  onJumpToGroup,
  showConfirmed = false,
  outstandingCount = 0,
  runnerQuestionCount = 0,
  vanPurchasePence = 0,
}: ReviewSummaryRailProps) {
  const hasMissingAnswers = outstandingCount > 0 || runnerQuestionCount > 0;
  return (
    <aside
      className="space-y-4 lg:sticky lg:top-6 lg:self-start"
      aria-label="Your work costs summary"
    >
      <div className="border-border bg-card rounded-2xl border p-5 shadow-sm">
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
        <fieldset className="bg-muted mt-5 flex h-3 overflow-hidden rounded-full">
          <legend className="sr-only">Breakdown of work costs</legend>
          {totals.bands.map((band) => (
            <BandPopover
              key={band.id}
              band={band}
              className={`h-3 min-w-0 ${BAND_STYLE[band.id]}`}
              style={{
                width: `${totals.foundPence ? (band.pence / totals.foundPence) * 100 : 0}%`,
              }}
            />
          ))}
        </fieldset>
        <div className="mt-3 space-y-1">
          {totals.bands.map((band) => (
            <BandPopover
              key={band.id}
              band={band}
              className="band-line flex w-full items-center justify-between gap-2 rounded-md px-1 py-1.5 text-left text-sm hover:bg-muted/60"
            />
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
            <span>Sorted</span>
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
          disabled={hasMissingAnswers}
          onClick={onConfirm}
        >
          Confirm answers
        </Button>
        {hasMissingAnswers ? (
          <p role="status" className="mt-2 text-sm">
            {outstandingCount > 0
              ? `${outstandingCount} ${outstandingCount === 1 ? "merchant still needs" : "merchants still need"} an answer.`
              : ""}
            {runnerQuestionCount > 0
              ? ` ${runnerQuestionCount} more ${runnerQuestionCount === 1 ? "question is" : "questions are"} below the cost groups.`
              : ""}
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
                  className="hover:bg-muted flex w-full items-start gap-3 rounded-md px-2 py-2 text-left text-sm focus-visible:ring-2 focus-visible:ring-ring"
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
                      {formatPence(
                        group.cards.reduce(
                          (sum, card) => sum + (card.claimablePence ?? 0),
                          0,
                        ) +
                          group.manualCosts.reduce(
                            (sum, item) => sum + item.workPence,
                            0,
                          ),
                      )}{" "}
                      counted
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
