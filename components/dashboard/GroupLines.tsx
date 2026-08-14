"use client";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { formatPence } from "@/lib/statement-parse/money";

/**
 * The individual payments behind a merchant group, behind a disclosure.
 *
 * WHY THIS EXISTS, and why it is not optional polish. The live-questions flow
 * asks ONE question per merchant group — "Screwfix, 7 payments, £412, is this
 * materials?" — so a single answer disposes of every payment in the group.
 * Aaron approved that model on 7 Aug 2026 on two conditions: "A is defensible
 * provided the subbie can expand a group to see the individual payments before
 * answering, and a single private-use percentage across a merchant group (e.g.
 * the year's phone bills) is exactly how you'd do it manually anyway." Without
 * this component the customer is asked to accept a total whose constituents
 * they cannot inspect, and it is their return, not ours.
 *
 * Presentational only. It renders `group.lines`, which the parse step
 * transcribed and `groupMoneyOut` summed; it computes nothing and decides
 * nothing.
 *
 * `category` is REQUIRED, and required for a compliance reason rather than a
 * typing preference. Aaron's 10 Aug 2026 ruling is that the customer must be
 * able to see "how each payment has been dealt with" before authorising the
 * total; an OPTIONAL prop would let a caller render a category-less line on
 * exactly the view whose purpose is showing the classification, and nothing
 * would fail.
 *
 * It is NULLABLE because `place_unknown` and `cash_withdrawal` carry no
 * category — that is what those questions ask. Null renders "Not yet
 * classified" rather than nothing, since an empty cell reads as "classified as
 * blank", a different and wrong claim.
 *
 * On the authorisation view the value comes from `ConfirmedClaim.category`,
 * NEVER from `proposal.outcome.category`: the customer may have overridden it,
 * and one field, not two, decides what a claim is filed under.
 */
export function GroupLines({
  group,
  category,
}: {
  group: MerchantGroup;
  category: ExpenseCategoryId | null;
}) {
  // Production groups always have at least one line (groupMoneyOut derives them
  // FROM lines), so an empty list is a fixture or a bug — and a disclosure that
  // opens onto nothing is worse than no disclosure.
  if (group.lines.length === 0) return null;

  const count = group.lines.length;

  return (
    <Collapsible data-slot="group-lines">
      <CollapsibleTrigger
        className="text-sm text-muted-foreground underline underline-offset-4"
        // The visible text is merchant-agnostic ("See the 3 payments"), which is
        // fine on a screen with one trigger but ambiguous on BatchSweep, where
        // several rows each carry one — a screen-reader user listing buttons
        // otherwise can't tell them apart. The accessible name names the merchant;
        // the visible text stays as-is because tests click it by text.
        aria-label={`See the ${count} payment${count === 1 ? "" : "s"} from ${group.exampleDescription}`}
      >
        {/* The count is on the trigger so the subbie knows how much sits behind
            it before deciding whether to look. */}
        See the {count} payment{count === 1 ? "" : "s"}
      </CollapsibleTrigger>
      <CollapsibleContent>
        {/* Caps the height rather than pushing the answer buttons off screen —
            a year of fuel stops is a long list. */}
        <ul className="mt-2 max-h-64 overflow-y-auto text-sm">
          {group.lines.map((line, i) => (
            <li
              // Bank lines carry no id and a merchant can legitimately bill the
              // same amount on the same day twice, so the index is the only
              // stable key available. The list is never reordered or filtered,
              // which is what makes an index-based key safe here.
              // biome-ignore lint/suspicious/noArrayIndexKey: no stable id exists; list order is fixed (see comment above).
              key={`${line.date}-${line.moneyOutPence}-${i}`}
              data-slot="group-line"
              className="flex justify-between gap-4 border-b border-border py-1 last:border-b-0"
            >
              <span className="text-muted-foreground">{line.date}</span>
              {/* Raw bank narrative — rendered as text, never as markup. `title`
                  is a no-op on touch (this audience's device), so a long
                  narrative wraps onto a second line via `break-words` instead
                  of being truncated with no way to read the tail; `title`
                  stays for the pointer-device case where hover works. */}
              <span
                className="min-w-0 flex-1 break-words"
                title={line.description}
              >
                {line.description}
              </span>
              <span data-slot="group-line-amount" className="tabular-nums">
                {formatPence(line.moneyOutPence)}
              </span>
              {/* The classification, on the line rather than implied by the
                  surrounding question — this is what makes the total drillable
                  in the sense Aaron requires. An unrecognised id falls back to
                  the same wording as null: we can't name it, so we don't. */}
              <span
                data-slot="group-line-category"
                className="shrink-0 text-muted-foreground"
              >
                {category === null
                  ? "Not yet classified"
                  : (expenseCategoryById(category)?.label ??
                    "Not yet classified")}
              </span>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
