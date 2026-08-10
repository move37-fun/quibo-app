"use client";

import { Button } from "@/components/ui/button";
import { VAT_REGISTRATION_THRESHOLD } from "@/config/tax-rates";
import { formatGBP } from "@/lib/format";

/**
 * VAT gate — out of scope for a self-serve estimate.
 *
 * Shown when the entered total is at/above the VAT-registration threshold: these
 * subbies are out of scope for the estimator, so we surface a "speak to us"
 * message instead of a refund range. No engine call, no calc_done event — the
 * container fires `calc_vat_gate` instead, and nothing in this file may call
 * `track()` or `calculateRefund()`.
 */
function VatGateStep({ onEdit }: { onEdit: () => void }) {
  return (
    <div>
      <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
        Let&rsquo;s talk
      </span>
      <h2 className="mt-2 text-2xl font-bold">This one needs a human</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        At {formatGBP(VAT_REGISTRATION_THRESHOLD)} or more you&rsquo;re into
        VAT-registration territory, so a quick estimate won&rsquo;t do your
        situation justice. Get in touch and we&rsquo;ll work it out with you
        properly.
      </p>

      <Button
        variant="subtle-link"
        size="block"
        onClick={onEdit}
        className="mt-3"
      >
        Edit my numbers
      </Button>

      <p className="text-muted-foreground mt-3 text-center text-xs">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </div>
  );
}

export { VatGateStep };
