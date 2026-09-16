"use client";

import { ChevronDown } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

/**
 * A titled disclosure with a chevron that turns: the one definition of the
 * shape four call sites were each hand-writing differently.
 *
 * ⛔ THE `group` ON THE TRIGGER IS LOAD-BEARING, NOT TIDINESS. Base UI stamps
 * `data-panel-open` on the TRIGGER, never on the icon inside it, so an icon
 * carrying a bare `data-[panel-open]:rotate-180` matches nothing and stays
 * frozen while the panel opens underneath it. The section then reads as inert,
 * which is exactly how it was reported (Gabriel, staging, 16 Sep 2026:
 * "I click the arrow, it opens the section, but nothing else happens").
 * `group` here plus `group-data-` on the icon is what couples them.
 *
 * `count` is OPTIONAL and omitting it renders no `(N)` at all, rather than
 * `(0)`: a group whose count is legitimately zero while its content reassures
 * ("We've got your CIS statements") must not contradict itself in its own
 * heading.
 *
 * `trailing` renders BELOW the content, inside the panel, so an action that
 * belongs to this section (Task 11's "Add more") is hidden with it rather than
 * left floating under a collapsed heading.
 */
export function CollapsibleSection({
  title,
  count,
  defaultOpen = true,
  trailing,
  className,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  trailing?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Collapsible
      data-slot="collapsible-section"
      defaultOpen={defaultOpen}
      className={className}
    >
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 text-left text-sm font-semibold transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span>{count === undefined ? title : `${title} (${count})`}</span>
        {/* Decorative: the trigger's own role and open state already carry the
            meaning for a screen reader. */}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        {children}
        {trailing ? <div className="mt-3">{trailing}</div> : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
