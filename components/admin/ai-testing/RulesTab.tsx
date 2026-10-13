import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { rulesDescriptor } from "@/lib/ai-testing/rules-descriptor";

export function RulesTab() {
  return (
    <Card>
      <CardContent className="pt-4">
        <p className="mb-4 text-sm text-muted-foreground">
          These rules are enforced in code. Editing prompt instructions does not
          change them.
        </p>
        <Accordion>
          {rulesDescriptor().map((rule) => (
            <AccordionItem key={rule.id} value={rule.id}>
              <AccordionTrigger>
                <span className="flex flex-wrap items-center gap-2">
                  {rule.title}
                  <Badge variant="outline">{rule.authority}</Badge>
                </span>
              </AccordionTrigger>
              <AccordionContent>
                <p>{rule.detail}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  Source: {rule.source}
                </p>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </CardContent>
    </Card>
  );
}
