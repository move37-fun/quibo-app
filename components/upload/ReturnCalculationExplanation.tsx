import { InfoIcon } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { FormCalculationRow } from "@/lib/filing/form-calculation-explanation";

function ExpenseBreakdown({ row }: { row: FormCalculationRow }) {
  return (
    <section aria-label="Allowable expense inputs">
      <h4 className="mb-2 text-sm font-semibold text-foreground">Inputs</h4>
      <div className="overflow-hidden rounded-lg border border-border">
        <Table>
          <TableCaption className="sr-only">
            Allowable expense inputs
          </TableCaption>
          <TableHeader className="bg-muted/50">
            <TableRow className="hover:bg-transparent">
              <TableHead className="px-3 text-xs uppercase tracking-wide text-muted-foreground">
                Source
              </TableHead>
              <TableHead className="px-3 text-right text-xs uppercase tracking-wide text-muted-foreground">
                Amount
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {row.expenseBreakdown?.length ? (
              row.expenseBreakdown.map((item) => (
                <TableRow key={item.label}>
                  <TableCell className="whitespace-normal break-words px-3 py-3 text-foreground">
                    {item.label}
                  </TableCell>
                  <TableCell className="px-3 py-3 text-right font-medium tabular-nums text-foreground">
                    {item.amount}
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={2}
                  className="px-3 py-3 text-muted-foreground"
                >
                  No allowable costs were confirmed.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
          <TableFooter>
            <TableRow className="hover:bg-transparent">
              <TableCell className="px-3 py-3 font-semibold text-foreground">
                Box 20 after rounding
              </TableCell>
              <TableCell className="px-3 py-3 text-right font-semibold tabular-nums text-foreground">
                {row.result}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      {Boolean(row.expenseDetails?.length) && (
        <div className="mt-4">
          <h5 className="mb-2 text-sm font-semibold text-foreground">
            Supporting calculations
          </h5>
          <div className="overflow-hidden rounded-lg border border-border">
            <Table>
              <TableCaption className="sr-only">
                Supporting expense calculations
              </TableCaption>
              <TableHeader className="hidden bg-muted/50 sm:table-header-group">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[36%] px-3 text-xs uppercase tracking-wide text-muted-foreground">
                    Source
                  </TableHead>
                  <TableHead className="px-3 text-xs uppercase tracking-wide text-muted-foreground">
                    Calculation
                  </TableHead>
                  <TableHead className="px-3 text-right text-xs uppercase tracking-wide text-muted-foreground">
                    Claimed
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {row.expenseDetails?.map((detail) => (
                  <TableRow
                    key={detail.id}
                    className="block p-3 sm:table-row sm:p-0"
                  >
                    <TableCell className="block whitespace-normal break-words p-0 font-medium text-foreground sm:table-cell sm:px-3 sm:py-3 sm:align-top">
                      {detail.source}
                    </TableCell>
                    <TableCell className="mt-1 block whitespace-normal break-words p-0 leading-relaxed text-muted-foreground sm:mt-0 sm:table-cell sm:px-3 sm:py-3 sm:align-top">
                      {detail.working}
                    </TableCell>
                    <TableCell className="mt-2 block whitespace-normal p-0 font-semibold tabular-nums text-foreground sm:mt-0 sm:table-cell sm:px-3 sm:py-3 sm:text-right sm:align-top">
                      <span className="font-normal text-muted-foreground sm:sr-only">
                        Claimed:{" "}
                      </span>
                      {detail.claimed ?? "See total above"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </section>
  );
}

function CalculationCard({ row }: { row: FormCalculationRow }) {
  return (
    <AccordionItem
      value={row.id}
      className="rounded-xl border border-border bg-card px-4 py-1 last:border-b sm:px-5"
    >
      <AccordionTrigger className="gap-3 py-3.5 hover:no-underline">
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-sm font-semibold text-foreground sm:text-base">
            {row.label}
          </span>
          <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
            {row.destination}
          </span>
        </span>
        <span className="shrink-0 text-right text-base font-semibold tabular-nums text-foreground sm:text-lg">
          {row.result}
        </span>
      </AccordionTrigger>
      <AccordionContent className="border-t border-border pb-4 pt-4">
        <div className="space-y-5">
          {row.expenseBreakdown ? (
            <ExpenseBreakdown row={row} />
          ) : (
            <section>
              <h4 className="text-sm font-semibold text-foreground">Inputs</h4>
              <ul className="mt-2 space-y-1.5 pl-5 text-sm leading-relaxed text-foreground marker:text-muted-foreground">
                {row.inputs.map((input) => (
                  <li key={input} className="list-disc break-words">
                    {input}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="border-t border-border pt-4">
            <h4 className="text-sm font-semibold text-foreground">
              Calculation
            </h4>
            <p className="mt-1.5 break-words text-sm leading-relaxed tabular-nums text-foreground">
              {row.formula}
            </p>
          </section>
          <Alert role="note" className="bg-muted/30 px-3 py-2.5">
            <InfoIcon
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <AlertTitle>Why this PDF field</AlertTitle>
            <AlertDescription>{row.reason}</AlertDescription>
          </Alert>
        </div>
      </AccordionContent>
    </AccordionItem>
  );
}

/** Readable account of which case values filled each official form box. */
export function ReturnCalculationExplanation({
  rows,
}: {
  rows: readonly FormCalculationRow[];
}) {
  return (
    <Card
      id="calculation-explanation"
      className="rounded-3xl p-5 sm:p-6"
      data-slot="calculation-explanation"
    >
      <Accordion multiple={false} defaultValue={["overview"]}>
        <AccordionItem value="overview" className="border-0">
          <AccordionTrigger className="py-0 text-xl font-bold hover:no-underline sm:text-2xl">
            How your figures were calculated
          </AccordionTrigger>
          <AccordionContent className="pb-0 pt-0">
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Your confirmed answers and documents provide the inputs below.
              Numbered destinations are boxes on the self-employment pages
              (SA103S). Individual costs are combined in box 20. The PDF
              appendix also lists your recorded Questions answers, including
              answers without a separate money box.
            </p>
            <Accordion multiple className="mt-5 gap-3">
              {rows.map((row) => (
                <CalculationCard key={row.id} row={row} />
              ))}
            </Accordion>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Card>
  );
}
