"use client";

import { type ReactNode, useState } from "react";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { FormValidationScope } from "./QuestionsFormNavigation";

/** Closed questions stay registered so validation can reveal and focus missing answers. */
export function QuestionSection({
  title,
  titleClassName,
  children,
}: {
  title: string;
  titleClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <CollapsibleSection
      title={title}
      titleClassName={titleClassName}
      open={open}
      onOpenChange={setOpen}
      keepMounted
      className="border-border bg-card rounded-2xl border p-5"
    >
      <FormValidationScope reveal={() => setOpen(true)}>
        {children}
      </FormValidationScope>
    </CollapsibleSection>
  );
}
