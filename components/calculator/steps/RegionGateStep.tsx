"use client";

import { Button } from "@/components/ui/button";

/**
 * Region gate — we don't cover this region yet.
 *
 * Shown when the subbie's main home is in a region we hold no signed-off income tax
 * band table for (Scotland today — see `isSupportedTaxRegion` in config/tax-rates.ts).
 * No engine call, no calc_done event: the container fires `calc_region_gate` instead,
 * and nothing in this file may call `track()` or `calculateRefund()`.
 *
 * DELIBERATELY OFFERS NO HUMAN, and that is the one thing not to "improve" here. Its
 * sibling VatGateStep says "get in touch and we'll work it out with you properly",
 * which is right for a VAT-registered subbie — they are a customer we want, just not
 * one a self-serve estimate suits. It would be a false promise here: Aaron declined to
 * confirm the Scottish bands on the grounds that he does not know Scottish rules, so
 * there is no one behind a "get in touch" link who can price this subbie's refund.
 * Adding a contact button would convert an honest refusal into a lead we cannot serve.
 *
 * Copy names the regions we DO cover rather than only the one we don't, so a subbie
 * in Wales or Northern Ireland who mis-clicked can tell at a glance that they qualify.
 */
function RegionGateStep({ onEdit }: { onEdit: () => void }) {
  return (
    <div>
      <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
        Not yet
      </span>
      <h2 className="mt-2 text-2xl font-bold">
        We can&rsquo;t do Scotland yet
      </h2>
      <p className="text-muted-foreground mt-2 text-sm">
        Scotland sets its own income tax bands, so we&rsquo;d only be guessing
        at your refund. Right now we cover England, Wales and Northern Ireland.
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

export { RegionGateStep };
