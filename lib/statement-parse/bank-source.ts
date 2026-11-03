import { PDF, type PDFPage } from "@libpdf/core";
import { bankSourceRowsDigest } from "./bank-source-digest";
import { inspectBankSourcePage } from "./bank-source-graphics";
import { PdfContentError } from "./pdf-content";

type ExtractedChar = ReturnType<
  PDFPage["extractText"]
>["lines"][number]["spans"][number]["chars"][number];

import { parseAmountToPence } from "./money";
import { isIsoDate } from "./protocol";
import {
  BANK_SOURCE_VALIDATOR_VERSION,
  MAX_BANK_SOURCE_ROWS,
} from "./running-balance";
import type { ParsedBankStatement, ParsedBankTransaction } from "./types";

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_PAGES = 200;
const MAX_CHARACTERS = 1_000_000;
const MONEY = /[+-]?(?:£\s*)?\d[\d,]*\.\d{2}\b/;
const DATE_TEXT =
  "(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/(?:\\d{4}|\\d{2})|\\d{1,2} [A-Za-z]{3,9} \\d{4})";
const PERIOD = new RegExp(
  `(?:statement period|period|from)[: ]+(${DATE_TEXT})\\s+(?:to|[-–])\\s+(${DATE_TEXT})`,
  "i",
);
const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

export interface BankSourceEvidence {
  validatorVersion: typeof BANK_SOURCE_VALIDATOR_VERSION;
  pageCount: number;
  rowCount: number;
  pageNumberCue: boolean;
  currency: "GBP";
  periodStart: string;
  periodEnd: string;
  accountNumberLast4: string;
  openingBalancePrinted: boolean;
  closingBalancePrinted: boolean;
  orderedRowsDigest: string;
}
export type BankSourceReason =
  | "resource_limit"
  | "unsupported_pdf"
  | "unsupported_layout"
  | "incomplete_pages"
  | "source_mismatch"
  | "missing_source_identity";
export type BankSourceResult =
  | { kind: "verified"; evidence: BankSourceEvidence }
  | { kind: "rejected"; reason: BankSourceReason };
type ColumnName =
  | "date"
  | "type"
  | "description"
  | "in"
  | "out"
  | "amount"
  | "balance";
type Column = { name: ColumnName; x: number };
type Source = {
  rows: ParsedBankTransaction[];
  periodStart: string | null;
  periodEnd: string | null;
  suffix: string | null;
  gbp: boolean;
  opening: number | null;
  closing: number | null;
};

class SourceRejection extends Error {
  constructor(readonly reason: BankSourceReason) {
    super(reason);
  }
}
function refuse(reason: BankSourceReason): never {
  throw new SourceRejection(reason);
}
const normal = (s: string) => s.replace(/\s+/g, " ").trim();

function printedDate(raw: string): string | null {
  const text = normal(raw);
  if (isIsoDate(text)) return text;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(text);
  const named = /^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})$/.exec(text);
  const day = slash?.[1] ?? named?.[1];
  const month =
    slash?.[2] ??
    (named
      ? String(MONTHS.indexOf(named[2].slice(0, 3).toLowerCase()) + 1)
      : null);
  let year = slash?.[3] ?? named?.[3];
  // A printed two-digit year is explicit; never infer an absent year from model data.
  if (year?.length === 2) year = `20${year}`;
  if (!day || !month || !year) return null;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isIsoDate(iso) ? iso : null;
}

/** Rebuild geometry from characters; PDF spans often merge multiple table cells. */
function positionedText(chars: ExtractedChar[]): {
  text: string;
  xs: number[];
} {
  let text = "";
  const xs: number[] = [];
  let previous: ExtractedChar | undefined;
  for (const char of [...chars].sort((a, b) => a.bbox.x - b.bbox.x)) {
    if (
      !Number.isFinite(char.bbox.x) ||
      !Number.isFinite(char.bbox.y) ||
      Array.from(char.char).some((c) => c.charCodeAt(0) < 9 || c === "\uFFFD")
    )
      refuse("unsupported_pdf");
    if (
      previous &&
      char.bbox.x - (previous.bbox.x + previous.bbox.width) >
        Math.max(1, char.fontSize * 0.25)
    ) {
      text += " ";
      xs.push(char.bbox.x);
    }
    text += char.char;
    xs.push(...Array.from({ length: char.char.length }, () => char.bbox.x));
    previous = char;
  }
  return { text, xs };
}

function header(chars: ExtractedChar[]): Column[] | null {
  const { text, xs } = positionedText(chars);
  const definitions: [ColumnName, RegExp][] = [
    ["date", /\bDate\b/i],
    ["type", /\bType\b/i],
    ["description", /\b(?:Narrative|Description|Payment details|Details)\b/i],
    ["in", /\b(?:Money in|Paid in|IN|Credits)\b/i],
    ["out", /\b(?:Money out|Paid out|OUT|Debits)\b/i],
    ["amount", /\bAmount(?: GBP)?\b/i],
    ["balance", /\bBalance\b/i],
  ];
  const columns: Column[] = [];
  for (const [name, regex] of definitions) {
    const match = regex.exec(text);
    if (match) columns.push({ name, x: xs[match.index] });
  }
  if (
    !columns.some((c) => c.name === "date") ||
    !columns.some((c) => c.name === "description") ||
    !columns.some((c) => c.name === "balance")
  )
    return null;
  const names = columns.map((c) => c.name);
  if (
    names.includes("amount")
      ? names.includes("in") || names.includes("out")
      : !names.includes("in") || !names.includes("out")
  )
    refuse("unsupported_layout");
  columns.sort((a, b) => a.x - b.x);
  if (columns[0].name !== "date" || columns.at(-1)?.name !== "balance")
    refuse("unsupported_layout");
  return columns;
}

function cells(
  chars: ExtractedChar[],
  columns: Column[],
): Partial<Record<ColumnName, string>> {
  const result: Partial<Record<ColumnName, string>> = {};
  for (const [i, col] of columns.entries()) {
    const left = col.x - 6;
    const right = columns[i + 1] ? columns[i + 1].x - 6 : Infinity;
    const selected = chars.filter((c) => c.bbox.x >= left && c.bbox.x < right);
    result[col.name] = normal(positionedText(selected).text);
  }
  if (chars.some((c) => c.char.trim() && c.bbox.x < columns[0].x - 6))
    refuse("unsupported_layout");
  return result;
}

function sourceAmount(text: string): number {
  const value = parseAmountToPence(text.replace(/^\+/, ""));
  if (value === null || !/\.\d{2}\)?$/.test(text)) refuse("unsupported_layout");
  return value;
}

function appendRow(
  chars: ExtractedChar[],
  columns: Column[],
  source: Source,
): void {
  const c = cells(chars, columns);
  const date = printedDate(c.date ?? "");
  if (!date) {
    if (
      c.date ||
      c.type ||
      c.in ||
      c.out ||
      c.amount ||
      c.balance ||
      !c.description ||
      !source.rows.length
    )
      refuse("unsupported_layout");
    source.rows[source.rows.length - 1].description += ` ${c.description}`;
    return;
  }
  if (!c.description || !c.balance) refuse("unsupported_layout");
  let moneyInPence: number | null = null;
  let moneyOutPence: number | null = null;
  if (columns.some((col) => col.name === "amount")) {
    if (!c.amount) refuse("unsupported_layout");
    const amount = sourceAmount(c.amount);
    if (amount === 0 && !/^[+-]/.test(c.amount)) refuse("unsupported_layout");
    if (amount < 0 || c.amount.startsWith("-")) moneyOutPence = -amount;
    else moneyInPence = amount;
  } else {
    if (!!c.in === !!c.out) refuse("unsupported_layout");
    if (c.in) moneyInPence = sourceAmount(c.in);
    if (c.out) moneyOutPence = sourceAmount(c.out);
    if ((moneyInPence ?? 0) < 0 || (moneyOutPence ?? 0) < 0)
      refuse("unsupported_layout");
  }
  source.rows.push({
    date,
    description: c.description,
    moneyInPence,
    moneyOutPence,
    runningBalancePence: sourceAmount(c.balance),
  });
  if (source.rows.length > MAX_BANK_SOURCE_ROWS) refuse("resource_limit");
}

async function extractSource(
  bytes: Uint8Array,
): Promise<{ source: Source; pageCount: number; pageNumberCue: boolean }> {
  if (bytes.byteLength > MAX_BYTES) refuse("resource_limit");
  const pdf = await PDF.load(bytes);
  const pageCount = pdf.getPageCount();
  if (!pageCount || pageCount > MAX_PAGES) refuse("resource_limit");
  const source: Source = {
    rows: [],
    periodStart: null,
    periodEnd: null,
    suffix: null,
    gbp: false,
    opening: null,
    closing: null,
  };
  let columns: Column[] | null = null;
  let characters = 0;
  let pageCues = 0;
  for (const [index, page] of pdf.getPages().entries()) {
    const extracted = await inspectBankSourcePage(pdf, page);
    const box = page.getCropBox();
    for (const line of extracted.lines) {
      for (const span of line.spans) {
        for (const char of span.chars) {
          if (!char.char.trim()) continue;
          const { x, y, width, height } = char.bbox;
          if (
            ![x, y, width, height, char.fontSize].every(Number.isFinite) ||
            width <= 0 ||
            height <= 0 ||
            char.fontSize <= 0 ||
            x < box.x ||
            y < box.y ||
            x + width > box.x + box.width ||
            y + height > box.y + box.height
          )
            refuse("unsupported_pdf");
        }
      }
    }
    characters += extracted.lines.reduce(
      (sum, l) => sum + l.spans.reduce((n, s) => n + s.chars.length, 0),
      0,
    );
    if (characters > MAX_CHARACTERS) refuse("resource_limit");
    let inTable = false;
    let pageRows = 0;
    let information = false;
    let cue = false;
    const beforeCount = source.rows.length;
    for (const line of [...extracted.lines].sort(
      (a, b) => b.baseline - a.baseline,
    )) {
      const chars = line.spans.flatMap((span) => span.chars);
      const text = normal(positionedText(chars).text);
      if (!text) continue;
      if (text === "SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT")
        continue;
      const pageNumber = /^Page (\d+) (?:of|\/) (\d+)$/i.exec(text);
      if (pageNumber) {
        if (
          cue ||
          Number(pageNumber[1]) !== index + 1 ||
          Number(pageNumber[2]) !== pageCount
        )
          refuse("incomplete_pages");
        cue = true;
        pageCues++;
        continue;
      }
      const detected = header(chars);
      if (detected) {
        columns = detected;
        inTable = true;
        continue;
      }
      const period = PERIOD.exec(text);
      if (period && !inTable) {
        const start = printedDate(period[1]);
        const end = printedDate(period[2]);
        if (
          !start ||
          !end ||
          start > end ||
          (source.periodStart && source.periodStart !== start) ||
          (source.periodEnd && source.periodEnd !== end)
        )
          refuse("source_mismatch");
        source.periodStart = start;
        source.periodEnd = end;
        continue;
      }
      if (/\b(?:EUR|USD|CHF|JPY|HKD)\b|[€$]/.test(text))
        refuse("source_mismatch");
      if (!inTable && /\b(?:GBP|pounds sterling)\b/i.test(text))
        source.gbp = true;
      const account =
        /^Account (?:number|no\.?|ending)[: ]+([\d *xX-]+)$/i.exec(text);
      if (account && !inTable) {
        const suffix = account[1].replace(/\D/g, "").slice(-4);
        if (suffix.length !== 4 || (source.suffix && source.suffix !== suffix))
          refuse("source_mismatch");
        source.suffix = suffix;
        continue;
      }
      const endpoint =
        /^(Opening balance|Closing balance|Balance brought forward|Balance carried forward)[: ]+(.+)$/i.exec(
          text,
        );
      if (endpoint) {
        const key = /opening|brought/i.test(endpoint[1])
          ? "opening"
          : "closing";
        const value = sourceAmount(endpoint[2]);
        if (source[key] !== null && source[key] !== value)
          refuse("source_mismatch");
        source[key] = value;
        continue;
      }
      if (/^Important information$/i.test(text) && !inTable) {
        information = true;
        continue;
      }
      if (information) {
        // Explicit small vocabulary: unknown pages are not silently discarded.
        if (text !== "Keep this statement for your records.")
          refuse("unsupported_layout");
        continue;
      }
      if (!inTable && columns && printedDate(cells(chars, columns).date ?? ""))
        inTable = true;
      if (inTable && columns) {
        appendRow(chars, columns, source);
        pageRows++;
        continue;
      }
      if (MONEY.test(text) || new RegExp(`^${DATE_TEXT}`).test(text))
        refuse("unsupported_layout");
    }
    if (extracted.images.length && !information) refuse("unsupported_layout");
    if (!information && (!pageRows || source.rows.length === beforeCount))
      refuse("unsupported_layout");
  }
  if (pageCues && pageCues !== pageCount) refuse("incomplete_pages");
  if (!source.gbp || !source.periodStart || !source.periodEnd || !source.suffix)
    refuse("missing_source_identity");
  return { source, pageCount, pageNumberCue: pageCues > 0 };
}

export async function verifyBankSource(
  bytes: Uint8Array,
  statement: ParsedBankStatement,
): Promise<BankSourceResult> {
  try {
    const { source, pageCount, pageNumberCue } = await extractSource(bytes);
    if (
      source.periodStart !== statement.periodStart ||
      source.periodEnd !== statement.periodEnd ||
      (statement.accountNumberLast4 !== null &&
        source.suffix !== statement.accountNumberLast4) ||
      (source.opening !== null &&
        source.opening !== statement.openingBalancePence) ||
      (source.closing !== null &&
        source.closing !== statement.closingBalancePence) ||
      source.rows.length !== statement.transactions.length
    )
      refuse("source_mismatch");
    for (const [i, row] of source.rows.entries()) {
      const model = statement.transactions[i];
      if (
        row.date !== model.date ||
        normal(row.description) !== normal(model.description) ||
        row.moneyInPence !== model.moneyInPence ||
        row.moneyOutPence !== model.moneyOutPence ||
        row.runningBalancePence !== model.runningBalancePence
      )
        refuse("source_mismatch");
    }
    return {
      kind: "verified",
      evidence: {
        validatorVersion: BANK_SOURCE_VALIDATOR_VERSION,
        pageCount,
        rowCount: source.rows.length,
        pageNumberCue,
        currency: "GBP",
        periodStart: source.periodStart as string,
        periodEnd: source.periodEnd as string,
        accountNumberLast4: source.suffix as string,
        openingBalancePrinted: source.opening !== null,
        closingBalancePrinted: source.closing !== null,
        orderedRowsDigest: await bankSourceRowsDigest(source.rows),
      },
    };
  } catch (error) {
    return {
      kind: "rejected",
      reason:
        error instanceof SourceRejection || error instanceof PdfContentError
          ? error.reason
          : "unsupported_pdf",
    };
  }
}
