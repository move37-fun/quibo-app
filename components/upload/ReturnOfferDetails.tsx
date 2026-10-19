import { Check, ShieldCheck } from "lucide-react";
import { formatPence } from "@/lib/expense-form/copy";

/** Lead with the customer's calculated refund; the download fee is secondary. */
export function ReturnOfferDetails({
  refundPence,
  paid,
}: {
  refundPence: number;
  paid: boolean;
}) {
  const balanceDue = refundPence < 0;
  return (
    <div className="space-y-6">
      <div className="grid gap-6 sm:grid-cols-[1.4fr_1fr] sm:items-center">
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
            <p className="text-base font-semibold">Your tax return PDF</p>
            <p className="font-heading text-3xl font-semibold tracking-tight">
              £99
            </p>
            <p className="mt-2 text-base font-medium">One-time download fee</p>
            <p className="mt-1 text-sm text-muted-foreground">
              No subscription. No percentage of your refund.
            </p>
          </div>
        )}
      </div>
      <div className="border-t border-border pt-6">
        <h3 className="text-xl font-semibold">Your return pack includes</h3>
        <ul className="mt-4 grid gap-4 sm:grid-cols-2">
          {[
            "Official SA100 and SA103S forms",
            "Your financial figures filled in",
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
      {!paid && (
        <div className="flex items-start gap-3 rounded-2xl border border-border p-5">
          <ShieldCheck aria-hidden className="mt-1 size-6 shrink-0" />
          <div>
            <h3 className="text-lg font-semibold">
              Your £99 fee-refund guarantee
            </h3>
            <p className="mt-2 text-base leading-relaxed">
              Claim a full refund of your £99 fee within three months of your
              filing date if HMRC pays you nothing or less than £99.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
