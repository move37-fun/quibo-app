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
import { expenseCalculationGroups } from "@/lib/filing/expense-calculation-groups";
import type { FormCalculationRow } from "@/lib/filing/form-calculation-explanation";

const pounds = (pence: number) =>
  (pence / 100).toLocaleString("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function SupportingExpenseTable({ row }: { row: FormCalculationRow }) {
  const details = row.expenseDetails ?? [];
  const categories = expenseCalculationGroups(details);
  const overallPence =
    row.expenseTotalPence ??
    details.reduce((sum, detail) => sum + detail.claimedPence, 0);

  return (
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
              Calculation and decision
            </TableHead>
            <TableHead className="px-3 text-right text-xs uppercase tracking-wide text-muted-foreground">
              Claimed
            </TableHead>
          </TableRow>
        </TableHeader>
        {categories.map(({ id, label, items, subtotal }) => {
          return (
            <TableBody key={id}>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead
                  scope="rowgroup"
                  colSpan={3}
                  className="px-3 py-2 text-sm font-semibold text-foreground"
                >
                  {label}
                </TableHead>
              </TableRow>
              {items.map((detail) => (
                <TableRow
                  key={detail.id}
                  className="block p-3 sm:table-row sm:p-0"
                >
                  <TableCell className="block whitespace-normal break-words p-0 font-medium text-foreground sm:table-cell sm:px-3 sm:py-3 sm:align-top">
                    {detail.source}
                  </TableCell>
                  <TableCell className="mt-1 block whitespace-normal break-words p-0 leading-relaxed text-muted-foreground sm:mt-0 sm:table-cell sm:px-3 sm:py-3 sm:align-top">
                    <span>{detail.working}</span>
                    {detail.claimedPence === 0 && (
                      <span className="mt-1 block font-medium text-foreground">
                        Why £0.00:{" "}
                        {detail.reason ??
                          "No amount was confirmed as a business expense for this item."}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="mt-2 block whitespace-normal p-0 font-semibold tabular-nums text-foreground sm:mt-0 sm:table-cell sm:px-3 sm:py-3 sm:text-right sm:align-top">
                    <span className="font-normal text-muted-foreground sm:sr-only">
                      Claimed:{" "}
                    </span>
                    {pounds(detail.claimedPence)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="bg-muted/20 hover:bg-muted/20">
                <TableCell
                  colSpan={2}
                  className="px-3 py-2 text-sm font-medium text-foreground"
                >
                  {label} subtotal
                </TableCell>
                <TableCell className="px-3 py-2 text-right font-semibold tabular-nums text-foreground">
                  {pounds(subtotal)}
                </TableCell>
              </TableRow>
            </TableBody>
          );
        })}
        <TableFooter>
          <TableRow className="hover:bg-transparent">
            <TableCell
              colSpan={2}
              className="px-3 py-3 font-semibold text-foreground"
            >
              Overall claimed total
            </TableCell>
            <TableCell className="px-3 py-3 text-right font-semibold tabular-nums text-foreground">
              {pounds(overallPence)}
            </TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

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
          <SupportingExpenseTable row={row} />
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            The overall total includes pence. SA103S box 20 shows the same costs
            rounded up to a whole pound: {row.result}.
          </p>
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
            {filingGuideCopy(row.destination)}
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
            <AlertTitle>Why this figure appears in the guide</AlertTitle>
            <AlertDescription>{filingGuideCopy(row.reason)}</AlertDescription>
          </Alert>
        </div>
      </AccordionContent>
    </AccordionItem>
  );
}

/** Historic purchased explanations keep their evidence unchanged in storage. */
function filingGuideCopy(value: string): string {
  return value
    .replaceAll("PDF calculation appendix", "Calculation breakdown")
    .replaceAll("separate PDF boxes", "separate guide figures")
    .replaceAll("purchased PDF", "purchased filing guide")
    .replaceAll("purchased filing table", "purchased filing guide");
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
      <Accordion multiple={false} defaultValue={[]}>
        <AccordionItem value="overview" className="border-0">
          <AccordionTrigger className="py-0 text-xl font-bold hover:no-underline sm:text-2xl">
            How your figures were calculated
          </AccordionTrigger>
          <AccordionContent className="pb-0 pt-0">
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Your confirmed answers and documents provide the inputs below.
              Numbered destinations are boxes on the self-employment pages
              (SA103S). Individual costs are combined in box 20. The filing
              table shows where to enter your totals. Keep your supporting
              records and answers for reference.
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
