import { Card } from "@/components/ui/card";
import type { FormCalculationRow } from "@/lib/filing/form-calculation-explanation";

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
      <details open>
        <summary className="cursor-pointer text-xl font-bold marker:text-muted-foreground">
          How your figures were calculated
        </summary>
        <p className="text-muted-foreground mt-2 text-sm">
          These are the figures used for the preview. Your confirmed answers and
          documents provide the inputs. Each numbered destination is a box on
          the self-employment pages (SA103S) in the PDF. Individual cost lines
          are combined in box 20 rather than printed in separate boxes. The PDF
          appendix also lists your recorded Questions answers, including answers
          that do not produce a separate money box.
        </p>
        <ol className="mt-5 space-y-4">
          {rows.map((row) => (
            <li
              key={row.id}
              className="border-border rounded-xl border p-4 text-sm"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-semibold">{row.label}</h3>
                <strong className="tabular-nums">{row.result}</strong>
              </div>
              <p className="text-muted-foreground mt-1">{row.destination}</p>
              <dl className="mt-3 space-y-2">
                <div>
                  <dt className="font-medium">Inputs</dt>
                  <dd>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      {row.inputs.map((input) => (
                        <li key={`${row.id}-${input}`} className="break-words">
                          {input}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
                <div>
                  <dt className="font-medium">Calculation</dt>
                  <dd className="mt-1 tabular-nums">{row.formula}</dd>
                </div>
                <div>
                  <dt className="font-medium">Why here</dt>
                  <dd className="text-muted-foreground mt-1">{row.reason}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ol>
      </details>
    </Card>
  );
}
