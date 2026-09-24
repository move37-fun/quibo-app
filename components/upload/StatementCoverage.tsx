"use client";

import { Check, CircleHelp, ExternalLink, Minus } from "lucide-react";
import { useMemo, useState } from "react";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import type { CustomerFileView } from "@/lib/upload/parse-progress";
import { statementCoverage } from "@/lib/upload/statement-coverage";
import { cn } from "@/lib/utils";

type DocumentKind = "statement" | "cis";

type CoverageFile = {
  name: string;
  fileRef?: string;
  kind: DocumentKind;
  periodStart?: string | null;
  periodEnd?: string | null;
  uploadedAt?: string | null;
};

const MONTHS = [
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
  "January",
  "February",
  "March",
] as const;

function monthBounds(taxYear: string, index: number) {
  const startYear = Number(taxYear.slice(0, 4));
  const year = index < 9 ? startYear : startYear + 1;
  const month = (index + 3) % 12;
  return {
    start: Date.UTC(year, month, 6),
    end: Date.UTC(year, month + 1, 5),
  };
}

function dateTimestamp(value: string | null | undefined) {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : timestamp;
}

function displayDate(value: string | null | undefined) {
  const timestamp = dateTimestamp(value);
  return timestamp === null
    ? null
    : new Intl.DateTimeFormat("en-GB", {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(timestamp);
}

function fileMetadata(file: CoverageFile) {
  const from = displayDate(file.periodStart);
  const to = displayDate(file.periodEnd);
  if (from && to) return `Statement period: ${from} to ${to}`;
  const uploadedAt = displayDate(file.uploadedAt);
  return uploadedAt
    ? `Uploaded: ${uploadedAt}`
    : "Statement period not available";
}

function MonthCell({
  month,
  kindLabel,
  covered,
  files,
  token,
}: {
  month: string;
  kindLabel: string;
  covered: boolean | null;
  files: readonly CoverageFile[];
  token: string;
}) {
  const [error, setError] = useState<string | null>(null);

  const openFile = async (file: CoverageFile) => {
    setError(null);
    const newTab = window.open("about:blank", "_blank");
    if (!newTab) {
      setError("Allow pop-ups to open this document in a new tab.");
      return;
    }
    newTab.opener = null;

    const response = await fetch("/api/dashboard/documents/file-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ownership: { kind: "token", token },
        kind: file.kind,
        fileRef: file.fileRef,
      }),
    }).catch(() => null);
    const result = response
      ? ((await response.json().catch(() => null)) as { url?: string } | null)
      : null;

    if (!response?.ok || !result?.url) {
      newTab.close();
      setError("We couldn’t open that document. Please try again.");
      return;
    }

    newTab.location.href = result.url;
  };

  return (
    <li className="min-w-0 text-center">
      <span
        className="text-muted-foreground block truncate text-[10px] font-medium uppercase"
        title={month}
      >
        {month.slice(0, 3)}
      </span>
      <HoverCard>
        <HoverCardTrigger
          render={<button type="button" />}
          aria-label={`${month} ${kindLabel}: ${covered === null ? "coverage unavailable" : covered ? "covered" : "missing"}. Show details.`}
          className={cn(
            "mx-auto mt-1 flex size-9 cursor-pointer items-center justify-center rounded-md border transition-colors",
            "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none",
            covered === true
              ? "border-primary bg-primary text-primary-foreground hover:bg-primary/80"
              : covered === null
                ? "border-border border-dashed bg-background text-muted-foreground hover:bg-muted/70"
                : "border-border bg-muted text-muted-foreground hover:bg-muted/70",
          )}
        >
          {covered === true ? (
            <Check aria-hidden className="size-4" />
          ) : covered === null ? (
            <CircleHelp aria-hidden className="size-4" />
          ) : (
            <Minus aria-hidden className="size-4" />
          )}
          <span className="sr-only">
            {covered === null
              ? "Coverage unavailable"
              : covered
                ? "Covered"
                : "Missing"}
          </span>
        </HoverCardTrigger>
        <HoverCardContent className="w-80 p-4" side="bottom" align="center">
          <div>
            <p className="font-semibold">
              {month} {kindLabel}
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              {covered === null
                ? "CIS statement periods are not available, so this month cannot be assessed."
                : covered
                  ? "This month is covered."
                  : "No document fully covers this month."}
            </p>
          </div>
          {files.length > 0 ? (
            <ul className="mt-3 space-y-2">
              {files.map((file) => (
                <li
                  className="rounded-md border border-border p-2"
                  key={file.fileRef ?? file.name}
                >
                  <button
                    type="button"
                    onClick={() => void openFile(file)}
                    disabled={!file.fileRef}
                    className="text-primary inline-flex max-w-full items-center gap-1 text-left text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                    aria-label={`Open ${file.name} in a new tab`}
                  >
                    <span className="truncate">{file.name}</span>
                    <ExternalLink aria-hidden className="size-3.5 shrink-0" />
                  </button>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {fileMetadata(file)}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 rounded-md border border-dashed border-border px-3 py-2 text-sm">
              {covered === null
                ? "CIS documents are not assigned to a month without a statement period."
                : "No document is available for this month and document type."}
            </p>
          )}
          {error && (
            <p className="text-destructive mt-2 text-sm" role="alert">
              {error}
            </p>
          )}
        </HoverCardContent>
      </HoverCard>
      <span className="sr-only">
        {month}:{" "}
        {covered === null
          ? "coverage unavailable"
          : covered
            ? "covered"
            : "missing"}
      </span>
    </li>
  );
}

function CoverageRow({
  label,
  files,
  coveredMonths,
  taxYear,
  token,
}: {
  label: string;
  files: readonly CoverageFile[];
  coveredMonths: readonly (boolean | null)[];
  taxYear: string;
  token: string;
}) {
  return (
    <div className="border-border grid gap-2 border-t py-3 first:border-t-0 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-center">
      <h3 className="text-sm font-medium">{label}</h3>
      <ol
        className="grid grid-cols-6 gap-1 sm:grid-cols-12"
        aria-label={`${label}, April to March`}
      >
        {MONTHS.map((month, index) => {
          const { start, end } = monthBounds(taxYear, index);
          const monthFiles = files.filter((file) => {
            const from = dateTimestamp(file.periodStart);
            const to = dateTimestamp(file.periodEnd);
            return from !== null && to !== null && from <= end && to >= start;
          });
          return (
            <MonthCell
              key={month}
              month={month}
              kindLabel={label.toLowerCase()}
              covered={
                coveredMonths[index] !== undefined
                  ? coveredMonths[index]
                  : false
              }
              files={monthFiles}
              token={token}
            />
          );
        })}
      </ol>
    </div>
  );
}

export function StatementCoverage({
  files,
  taxYear,
  token,
}: {
  files: readonly CustomerFileView[];
  taxYear: string;
  token: string;
}) {
  const bankFiles = useMemo(
    () => files.filter((file) => (file.family ?? "bank") === "bank"),
    [files],
  );
  const cardFiles = useMemo(
    () => files.filter((file) => file.family === "credit_card"),
    [files],
  );
  const bankCoverage = statementCoverage(bankFiles, taxYear);
  const cardCoverage = statementCoverage(cardFiles, taxYear);
  return (
    <section
      aria-labelledby="statement-coverage-heading"
      className="border-border bg-card rounded-xl border p-5"
    >
      <h2 id="statement-coverage-heading" className="text-lg font-semibold">
        Statement coverage for {taxYear}
      </h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Covered months are marked in amber. Select any month to see its
        documents.
      </p>
      <div className="mt-3">
        <CoverageRow
          label="Bank statements"
          files={bankFiles.map((file) => ({
            ...file,
            kind: "statement" as const,
          }))}
          coveredMonths={
            bankCoverage?.months.map((month) => month.covered) ?? []
          }
          taxYear={taxYear}
          token={token}
        />
        <CoverageRow
          label="Credit card statements"
          files={cardFiles.map((file) => ({
            ...file,
            kind: "statement" as const,
          }))}
          coveredMonths={
            cardCoverage?.months.map((month) => month.covered) ?? []
          }
          taxYear={taxYear}
          token={token}
        />
      </div>
    </section>
  );
}
