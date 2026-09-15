"use client";

import Link from "next/link";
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
 *
 * ⛔ THE "GET IN TOUCH" LINK IS THE POINT OF THIS SCREEN, NOT DECORATION.
 * This copy promised a human from the day it shipped and, until 15 Sep 2026,
 * rendered nothing to press: the only control was "Edit my numbers", so the sole
 * action offered to a subbie we had just called a customer we want was to go back
 * and change the income figure that had disqualified them. A VAT-registered
 * subcontractor is the most valuable lead the calculator sees, and this screen
 * dropped every one of them. `calc_vat_gate` recorded that it happened, with no
 * contact details attached to act on.
 *
 * ⚠️ DO NOT "harmonise" this with `RegionGateStep` by removing the link. That
 * screen deliberately offers no human, because Aaron declined to confirm the
 * Scottish bands and nobody behind a contact form can price that refund. Here the
 * opposite is true. The two gates look alike and mean opposite things; both test
 * files pin their own half.
 */
function VatGateStep({ onEdit }: { onEdit: () => void }) {
  return (
    <div>
      <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
        Let&rsquo;s talk
      </span>
      <h2 className="mt-2 text-2xl font-bold">This one needs a human</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        At {formatGBP(VAT_REGISTRATION_THRESHOLD)} or more you’re into
        VAT-registration territory, so a quick estimate won’t do your situation
        justice. Get in touch and we’ll work it out with you properly.
      </p>

      {/* PRIMARY, and above "Edit my numbers" deliberately: getting in touch is
          what the sentence above just offered, and editing the figure is the
          lesser action (it only helps someone who mistyped). `render` rather than
          `asChild`: this is shadcn's base-nova style on Base UI, which has no
          `asChild`. An ordinary in-app navigation, so next/link is right here and
          the subbie's figures survive in sessionStorage if they come back. */}
      <Button render={<Link href="/contact" />} className="w-full mt-5">
        Get in touch
      </Button>

      <Button variant="subtle-link" onClick={onEdit} className="w-full mt-3">
        Edit my numbers
      </Button>

      <p className="text-muted-foreground mt-3 text-center text-xs">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </div>
  );
}

export { VatGateStep };
