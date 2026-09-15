"use client";

import { ChevronDown } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

/**
 * One document family — CIS statements, bank statements or credit card
 * statements — behind a disclosure, so a long list does not push the rest of
 * the page down.
 *
 * *"Please also make each document type collapsible, such as bank statements
 * and credit card statements, so users do not need to scroll too much."*
 * (Gabriel, staging, 15 Sep 2026.)
 *
 * ⚠️ DEFAULT OPEN, NOT CLOSED. The point of the step this renders inside is to
 * show the subbie their documents being read: collapsing is a relief valve for
 * a long list, never the resting state a subbie lands on. `defaultOpen`
 * exists so a caller CAN start a group closed, but every call site in this
 * codebase leaves it at its default.
 *
 * The count sits inside the trigger itself, not beside it, so a closed group
 * still says how many files it holds rather than going silent the moment it
 * is collapsed.
 *
 * Presentational only: it groups whatever `children` it is given and decides
 * nothing about document state. `family` itself is a grouping label carried by
 * the caller — see the module doc on `lib/upload/parse-progress.ts`.
 *
 * ⚠️ `count` IS OPTIONAL (FIX 4, 15 Sep 2026). Omitting it renders the title
 * with no `(N)` at all, rather than `(0)` — the CIS group's own count is
 * `cis.files.length`, which is exactly `0` in the one state whose entire
 * purpose is to reassure ("We've got your CIS statements", when the arrival
 * marker fired but the storage listing did not answer). A heading reading
 * "CIS statements (0)" directly above that sentence contradicted it. Pass
 * `count={n || undefined}` at the call site whenever `0` is reachable and
 * should read as "nothing to count" rather than "we hold nothing".
 */
export function DocumentFamilyGroup({
  title,
  count,
  defaultOpen = true,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Collapsible
      data-slot="document-family-group"
      defaultOpen={defaultOpen}
      className="border-border border-b pb-4 last:border-b-0 last:pb-0"
    >
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 py-1 text-left text-sm font-semibold">
        <span>{count === undefined ? title : `${title} (${count})`}</span>
        {/* Decorative only: the trigger's own role="button" and the
            open/closed state it exposes already carry the meaning for a
            screen reader. Rotated via the `data-panel-open` attribute Base UI
            stamps on the trigger while open, so no local state is needed. */}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 transition-transform data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}
