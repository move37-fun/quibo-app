import { Check, ShieldCheck } from "lucide-react";
import { QUIBO_FEE_AMOUNT } from "@/config/billing";
import { formatPence } from "@/lib/expense-form/copy";

/** Pricing Component 03's price and feature hierarchy, adapted to one Quibo pack. */
export function ReturnOfferDetails({
  refundPence,
  paid,
}: {
  refundPence: number;
  paid: boolean;
}) {
  const afterFeePence = refundPence - QUIBO_FEE_AMOUNT;
  return (
    <div className="space-y-6">
      <div className="grid gap-6 sm:grid-cols-2 sm:items-center">
        <div className="space-y-3">
          <h2 className="text-lg font-medium">Your calculated refund</h2>
          <p className="font-heading text-4xl font-semibold tracking-tight tabular-nums sm:text-5xl">
            {formatPence(refundPence)}
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Calculated from your confirmed answers and documents. HMRC decides
            the amount it repays.
          </p>
        </div>
        {!paid && (
          <div className="rounded-2xl border border-primary/30 bg-primary/10 p-5 sm:p-6">
            <p className="text-base font-semibold">Your tax return PDF</p>
            <p className="font-heading mt-2 text-6xl font-bold tracking-tight">
              £99
            </p>
            <p className="mt-2 text-base font-medium">One-time download fee</p>
            <p className="mt-1 text-sm text-muted-foreground">
              No subscription. No percentage of your refund.
            </p>
          </div>
        )}
      </div>
      {!paid && afterFeePence > 0 && (
        <div className="rounded-2xl bg-muted p-5 sm:p-6">
          <p className="text-base font-medium">
            Your calculated refund after the £99 fee
          </p>
          <p className="font-heading mt-2 text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
            {formatPence(afterFeePence)}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            Based on HMRC paying the calculated refund above.
          </p>
        </div>
      )}
      <div className="border-t border-border pt-6">
        <h3 className="text-xl font-semibold">Your return pack includes</h3>
        <ul className="mt-4 grid gap-4 sm:grid-cols-2">
          {[
            "Official SA100 and SA103S forms",
            "Your financial figures filled in",
            "A clear breakdown of your calculations",
            "Download after successful payment",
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
