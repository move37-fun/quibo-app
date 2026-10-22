"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ContactForm } from "./ContactForm";

/** Shared support entry point; fixed step context helps staff identify recurring issues. */
export function SupportDialog({
  context,
  label = "Need help? Contact support",
}: {
  context: "questions" | "paid-return";
  label?: string;
}) {
  return (
    <Dialog>
      <DialogTrigger
        render={<Button variant="subtle-link" type="button" />}
        className="h-auto w-fit p-0 text-sm underline underline-offset-4"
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
        <ContactForm context={context} framed={false} />
      </DialogContent>
    </Dialog>
  );
}
