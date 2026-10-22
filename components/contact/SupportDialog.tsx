"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { cn } from "@/lib/utils";
import { ContactForm } from "./ContactForm";

/** Shared support entry point; attribution stays separate from the customer's message. */
export function SupportDialog({
  entryPoint,
  label = "Need help? Contact support",
  className,
  ownership,
  buttonVariant = "subtle-link",
}: {
  entryPoint: string;
  label?: string;
  className?: string;
  ownership?: CaseOwnership;
  buttonVariant?: "subtle-link" | "outline";
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant={buttonVariant} type="button" />}
        className={cn(
          buttonVariant === "subtle-link"
            ? "h-auto w-fit p-0 text-sm underline underline-offset-4"
            : "w-fit",
          className,
        )}
      >
        {label}
      </DialogTrigger>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
        keepMounted
      >
        <DialogHeader>
          <DialogTitle>Contact support</DialogTitle>
          <DialogDescription>
            Tell us what you need help with or share feedback about your
            experience.
          </DialogDescription>
        </DialogHeader>
        <ContactForm
          key={ownership ? JSON.stringify(ownership) : "general"}
          entryPoint={entryPoint}
          framed={false}
          documentOwnership={ownership}
          active={open}
        />
      </DialogContent>
    </Dialog>
  );
}
