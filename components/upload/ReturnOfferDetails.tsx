import { Check, ShieldCheck } from "lucide-react";
import { formatPence } from "@/lib/expense-form/copy";
import { cn } from "@/lib/utils";

/** Lead with the customer's calculated refund; the filing-guide fee is secondary. */
export function ReturnOfferDetails({
  refundPence,
  paid,
  upfrontFeePence,
}: {
  refundPence: number;
  paid: boolean;
  upfrontFeePence?: number | null;
}) {
  const balanceDue = refundPence < 0;
  const feeLabel = upfrontFeePence ? formatPence(upfrontFeePence) : "£99";
  return (
    <div className="space-y-6">
      <div
        className={cn(
          "grid gap-6 sm:items-center",
          !paid && "sm:grid-cols-[1.4fr_1fr]",
        )}
      >
        <div className="@container min-w-0 space-y-3 rounded-2xl border border-primary/30 bg-primary/10 p-5 sm:p-6">
          <h2 className="text-lg font-medium">
            {balanceDue
              ? "Your calculated balance due"
              : "Your calculated refund"}
          </h2>
          <p className="font-heading text-[clamp(2.25rem,15cqi,3.75rem)] font-bold tracking-tight tabular-nums [overflow-wrap:anywhere]">
            {formatPence(Math.abs(refundPence))}
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Calculated from your confirmed answers and documents.{" "}
            {balanceDue
              ? "HMRC decides your final tax liability."
              : "HMRC decides the amount it repays."}
          </p>
        </div>
        {!paid && (
          <div className="min-w-0 space-y-2 p-2 sm:p-4">
            <p className="text-base font-semibold">Your online filing guide</p>
            <p className="font-heading text-3xl font-semibold tracking-tight">
              {feeLabel}
            </p>
            <p className="mt-2 text-base font-medium">
              {upfrontFeePence ? "Already paid" : "One-time fee"}
            </p>
            <p className="mt-3 flex items-start gap-2 text-base font-medium leading-relaxed text-foreground">
              <ShieldCheck aria-hidden className="mt-1 size-4 shrink-0" />
              <span>
                No subscription. No percentage of your refund. Claim a full
                refund of your {feeLabel} fee within three months of your filing
                date if HMRC pays you nothing or less than {feeLabel}.
              </span>
            </p>
          </div>
        )}
      </div>
      {!paid && (
        <div className="border-t border-border pt-6">
          <h3 className="text-xl font-semibold">
            Your online filing guide includes
          </h3>
          <ul className="mt-4 grid gap-4 sm:grid-cols-2">
            {[
              "Your figures matched to HMRC’s questions",
              "Copyable income, expenses and CIS deductions",
              "A clear breakdown of your calculations",
              "Step-by-step guide to filing online with HMRC",
            ].map((benefit) => (
              <li
                key={benefit}
                className="flex items-start gap-3 text-base font-medium leading-relaxed"
              >
                <Check aria-hidden className="mt-1 size-5 shrink-0" />
                {benefit}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
