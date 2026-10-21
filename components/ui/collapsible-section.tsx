"use client";

import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  titleClassName,
  count,
  defaultOpen = true,
  documentFamily,
  trailing,
  className,
  children,
  open,
  onOpenChange,
  keepMounted = false,
}: {
  title: string;
  titleClassName?: string;
  count?: number;
  defaultOpen?: boolean;
  documentFamily?: "bank" | "credit_card";
  trailing?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  keepMounted?: boolean;
}) {
  return (
    <Collapsible
      data-slot="collapsible-section"
      data-document-family={documentFamily}
      defaultOpen={defaultOpen}
      open={open}
      onOpenChange={onOpenChange}
      className={className}
    >
      <div className="flex items-center justify-between gap-2 py-1">
        <span className={titleClassName ?? "text-sm font-semibold"}>
          {count === undefined ? title : `${title} (${count})`}
        </span>
        <CollapsibleTrigger
          render={<Button variant="ghost" size="icon" />}
          className="group"
          aria-label={`Toggle ${title}`}
        >
          <ChevronDown
            aria-hidden
            className="size-4 transition-transform group-data-[panel-open]:rotate-180"
          />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="mt-2" keepMounted={keepMounted}>
        {children}
        {trailing ? <div className="mt-3">{trailing}</div> : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
