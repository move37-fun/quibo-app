/** Section 9 — FAQ. TRADE + FIXED.
 *  Shared (trade_id null) + trade-specific FAQs, already merged and ordered by
 *  sort_order in the content loader. Wraps the shadcn Accordion. */

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import type { TradeFaq } from "@/lib/content/types";

export function FaqSection({ faqs }: { faqs: TradeFaq[] }) {
  if (faqs.length === 0) return null;

  return (
    <section className="mx-auto w-full max-w-3xl px-5 py-14">
      <h2 className="text-2xl font-bold sm:text-3xl">Questions, answered</h2>
      <Accordion type="single" collapsible className="mt-7 space-y-3">
        {faqs.map((faq, i) => (
          <AccordionItem
            key={`${i}-${faq.question}`}
            value={`faq-${i}`}
            className="bg-card rounded-2xl border px-5 last:border-b"
          >
            <AccordionTrigger className="text-left text-base font-semibold hover:no-underline">
              {faq.question}
            </AccordionTrigger>
            <AccordionContent className="text-muted-foreground text-sm">
              {faq.answer}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}
