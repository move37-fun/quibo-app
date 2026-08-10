"use client";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import { formatPence } from "@/lib/statement-parse/money";

/**
 * The individual payments behind a merchant group, behind a disclosure.
 *
 * WHY THIS EXISTS, and why it is not optional polish. The live-questions flow
 * asks ONE question per merchant group — "Screwfix, 7 payments, £412, is this
 * materials?" — so a single answer disposes of every payment in the group.
 * Aaron approved that model on 7 Aug 2026 on one condition: "A is defensible
 * provided the subbie can expand a group to see the individual payments before
 * answering." Without this component the customer is asked to accept a total
 * whose constituents they cannot inspect, and it is their return, not ours.
 *
 * Presentational only. It renders `group.lines`, which the parse step
 * transcribed and `groupMoneyOut` summed; it computes nothing and decides
 * nothing.
 */
export function GroupLines({ group }: { group: MerchantGroup }) {
  // Production groups always have at least one line (groupMoneyOut derives them
  // FROM lines), so an empty list is a fixture or a bug — and a disclosure that
  // opens onto nothing is worse than no disclosure.
  if (group.lines.length === 0) return null;

  const count = group.lines.length;

  return (
    <Collapsible data-slot="group-lines">
      <CollapsibleTrigger className="text-sm text-muted-foreground underline underline-offset-4">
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
              {/* Raw bank narrative — rendered as text, never as markup. */}
              <span className="min-w-0 flex-1 truncate">
                {line.description}
              </span>
              <span data-slot="group-line-amount" className="tabular-nums">
                {formatPence(line.moneyOutPence)}
              </span>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
