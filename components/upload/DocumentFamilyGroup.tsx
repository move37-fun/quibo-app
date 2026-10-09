"use client";

import { CollapsibleSection } from "@/components/ui/collapsible-section";

/**
 * One document family — CIS statements, bank statements or credit card
 * statements — behind a disclosure, so a long list does not push the rest of
 * the page down.
 *
 * *"Please also make each document type collapsible, such as bank statements
 * and credit card statements, so users do not need to scroll too much."*
 * (Gabriel, staging, 15 Sep 2026.)
 *
 * NOW A THIN NAME OVER `CollapsibleSection` (16 Sep 2026). It used to own its
 * own trigger and chevron, and the chevron never turned: see that component's
 * own doc for the `group` rule this delegation exists to stop re-breaking.
 *
 * ⚠️ DEFAULT OPEN, NOT CLOSED. Collapsing is a relief valve for a long list,
 * never the resting state a subbie lands on.
 *
 * ⚠️ `count` IS OPTIONAL. Pass `count={n || undefined}` wherever `0` is
 * reachable and should read as "nothing to count" rather than "we hold
 * nothing" — the CIS group's reassurance state is exactly that.
 */
export function DocumentFamilyGroup({
  title,
  count,
  defaultOpen = true,
  documentFamily,
  trailing,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  documentFamily?: "bank" | "credit_card";
  trailing?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <CollapsibleSection
      documentFamily={documentFamily}
      title={title}
      count={count}
      defaultOpen={defaultOpen}
      trailing={trailing}
      className="border-border border-b pb-4 last:border-b-0 last:pb-0"
    >
      {children}
    </CollapsibleSection>
  );
}
