"use client";

import { CopyFigureButton } from "@/components/file-help/CopyFigureButton";
import { ONLINE_FILING_FIELDS } from "@/config/online-filing-fields";
import type { HandoverRow, OnlineHandover } from "@/lib/filing/online-handover";

/** Present the saved handover without recalculating, defaulting or combining any amount. */
export function OnlineFilingTable({ handover }: { handover: OnlineHandover }) {
  const inputs = handover.figures.filter(
    (row) => !ONLINE_FILING_FIELDS[row.box]?.comparison,
  );
  const comparisons = handover.figures.filter(
    (row) => ONLINE_FILING_FIELDS[row.box]?.comparison,
  );
  return (
    <section
      id="filing-table"
      className="space-y-5"
      aria-labelledby="filing-table-title"
    >
      <div className="space-y-2">
        <h3 id="filing-table-title" className="text-xl font-semibold">
          Your {handover.taxYear} filing table
        </h3>
        <p className="text-sm leading-relaxed text-muted-foreground">
          These are your saved, confirmed figures. Enter them in the
          self-employment section of your HMRC return. Copy buttons copy numbers
          without a £ sign or commas.
        </p>
      </div>
      <FigureTable rows={inputs} caption="Figures to enter on HMRC" />
      <p className="rounded-xl border border-border bg-muted/40 p-4 text-sm leading-relaxed">
        Do not also claim the trading allowance when using these expenses and
        allowances. Materials, mileage and individual payments already included
        in the expense total must not be added again.
      </p>
      <FigureTable
        rows={comparisons}
        caption="Figures to check against HMRC"
        comparison
      />
      <p className="text-sm leading-relaxed text-muted-foreground">
        HMRC calculates your profits and final tax from all the sections you
        complete. Your estimated refund and Quibo’s fee are not entries in this
        table. If figures differ, check your entries and other income before
        submitting.
      </p>
    </section>
  );
}

function FigureTable({
  rows,
  caption,
  comparison = false,
}: {
  rows: HandoverRow[];
  caption: string;
  comparison?: boolean;
}) {
  return (
    <table
      className="w-full table-fixed text-left text-sm"
      aria-label={caption}
    >
      <caption className="mb-3 text-left text-base font-semibold text-foreground [caption-side:top]">
        {caption}
      </caption>
      <colgroup>
        <col className="w-2/3 sm:w-3/4" />
        <col />
      </colgroup>
      <thead className="sr-only sm:not-sr-only sm:table-header-group">
        <tr className="border-b border-border">
          <th className="w-3/4 py-3 pr-4" scope="col">
            HMRC question and where to find it
          </th>
          <th className="py-3 text-right" scope="col">
            Your amount
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const field = ONLINE_FILING_FIELDS[row.box];
          return (
            <tr
              key={row.box}
              className="border-b border-border align-top last:border-b-0"
            >
              <th scope="row" className="py-4 pr-4 font-normal">
                <span className="block font-semibold">
                  {field?.label ?? row.label}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {field?.section ?? "Self-employment"} · SA103S box {row.box}
                </span>
                <span className="mt-2 block leading-relaxed text-muted-foreground">
                  {field?.instruction ?? row.hint}
                </span>
              </th>
              <td className="py-4 text-right">
                {row.action.kind === "copy" ? (
                  <div className="flex flex-col items-end gap-2 [&>button]:self-end">
                    <span className="font-semibold tabular-nums">
                      {row.action.display}
                    </span>
                    {!comparison && (
                      <CopyFigureButton
                        value={row.action.copyValue}
                        label={field?.label ?? row.label}
                      />
                    )}
                    {comparison && (
                      <span className="text-xs text-muted-foreground">
                        Check only
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-xs leading-relaxed text-muted-foreground">
                    No amount supplied
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
