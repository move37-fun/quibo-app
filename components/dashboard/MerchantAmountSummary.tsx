import { formatPence } from "@/lib/expense-form/copy";

/** The same found/count layout for ordinary and aggregated vehicle merchants. */
export function MerchantAmountSummary({
  foundPence,
  countedPence,
  leftOutPence,
}: {
  foundPence: number;
  countedPence: number;
  leftOutPence?: number;
}) {
  return (
    <span className="min-w-0 tabular-nums sm:text-right">
      <span className="text-muted-foreground block text-sm font-medium">
        {formatPence(foundPence)} found
      </span>
      <span className="text-foreground block text-base font-semibold leading-snug">
        {leftOutPence === undefined
          ? `${formatPence(countedPence)} counted`
          : `${formatPence(leftOutPence)} left out`}
      </span>
    </span>
  );
}
