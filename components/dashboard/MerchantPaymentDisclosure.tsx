"use client";

import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { PAYMENT_SELECTION_INSTRUCTION } from "./PaymentSelection";

/** Shared trigger for ordinary merchant cards and each merchant inside Van costs. */
export function MerchantPaymentButton({
  open,
  count,
  merchantName,
  id,
}: {
  open: boolean;
  count: number;
  merchantName: string;
  id: string;
}) {
  return (
    <CollapsibleTrigger
      render={<Button variant="outline" size="lg" />}
      className="group h-auto min-h-9 w-full justify-between py-2 text-left whitespace-normal"
      data-merchant-trigger={id}
      aria-label={`${open ? "Hide" : "View"} ${count} payment${count === 1 ? "" : "s"} from ${merchantName}`}
    >
      <span>
        {open ? "Hide" : "View"} {count} payment{count === 1 ? "" : "s"}
      </span>
      <ChevronDown
        aria-hidden
        className="size-4 transition-transform group-data-[panel-open]:rotate-180"
      />
    </CollapsibleTrigger>
  );
}

/** Vehicle merchants control only their own table, despite sharing one parent card. */
export function VehicleMerchantPayments({
  merchantKey,
  merchantName,
  count,
  children,
}: {
  merchantKey: string;
  merchantName: string;
  count: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <MerchantPaymentButton
        open={open}
        count={count}
        merchantName={merchantName}
        id={merchantKey}
      />
      <CollapsibleContent className="border-border mt-2 space-y-2 border-t pt-3">
        <p className="text-muted-foreground text-sm">
          {PAYMENT_SELECTION_INSTRUCTION}
        </p>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
