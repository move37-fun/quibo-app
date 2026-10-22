"use client";

import { type ReactNode, useState } from "react";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { FormValidationScope } from "./QuestionsFormNavigation";
import { QUESTION_CARD_TITLE_CLASS } from "./question-card-title-style";

/** Questions stay mounted when closed so validation can reveal and focus missing answers. */
export function QuestionSection({
  title,
  titleClassName,
  children,
  defaultOpen = false,
}: {
  title: string;
  titleClassName?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <CollapsibleSection
      title={title}
      titleClassName={titleClassName ?? QUESTION_CARD_TITLE_CLASS}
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
