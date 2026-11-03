import {
  PDF,
  type PDFPage,
  PdfArray,
  type PdfObject,
  PdfStream,
} from "@libpdf/core";
import { bankSourceRowsDigest } from "./bank-source-digest";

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

/** No model fields are consulted while enumerating the source pages and rows. */
/** Bounded direct-text support. Reject drawing features whose visibility the text
 * extractor cannot establish. Conservative false rejections are intentional. */
function requireVisibleTextPage(pdf: PDF, page: PDFPage) {
  const resources = page.getResources();
  const media = page.getMediaBox(),
    crop = page.getCropBox();
  if (
    ["x", "y", "width", "height"].some(
      (key) =>
        media[key as keyof typeof media] !== crop[key as keyof typeof crop],
    )
  )
    refuse("unsupported_pdf");
  if (
    page.rotation ||
    ["XObject", "ExtGState", "Pattern", "Shading", "Properties"].some((key) =>
      resources.has(key),
    ) ||
    page.dict.has("Annots") ||
    pdf.getCatalog().has("OCProperties")
  )
    refuse("unsupported_pdf");
  const resolve = (ref: Parameters<typeof pdf.context.resolve>[0]) =>
    pdf.context.resolve(ref);
  const fonts = resources.getDict("Font", resolve);
  if (fonts)
    for (const [key] of fonts)
      if (
        fonts.getDict(key.value, resolve)?.getName("Subtype")?.value === "Type3"
      )
        refuse("unsupported_pdf");
  let bytes = 0;
  const streams: string[] = [];
  const check = (object: PdfObject | undefined, depth = 0): void => {
    if (depth > 8) refuse("unsupported_pdf");
    if (object?.type === "ref") {
      check(resolve(object) ?? undefined, depth + 1);
      return;
    }
    if (object instanceof PdfArray) {
      for (const item of object) check(item, depth + 1);
      return;
    }
    if (!(object instanceof PdfStream)) refuse("unsupported_pdf");
    const decoded = object.getDecodedData();
    bytes += decoded.byteLength;
    if (bytes > 20 * 1024 * 1024) refuse("resource_limit");
    streams.push(new TextDecoder("latin1").decode(decoded));
  };
  check(page.dict.get("Contents"));
  // Contents arrays share operands and graphics state. Inspect the complete
  // logical stream, never each physical object in isolation.
  const content = streams.join("\n");
  // Raw lexical screening deliberately also rejects suspicious tokens in strings.
  // This cannot silently interpret unsupported paint/clipping/opacity as visible.
  if (
    content.includes("%") ||
    /(?:^|[\s\0()[\]<>/])(?:Tr|gs|W\*?|f\*?|F|B\*?|b\*?|S|s|sh|Do|BI|BDC|BMC|scn?|SCN?|cs|CS)(?=$|[\s\0()[\]<>/])/.test(
      content,
    )
  )
    refuse("unsupported_pdf");
  const num = "([+-]?(?:\\d*\\.\\d+|\\d+))";
  const color = new RegExp(
    `(?:^|[\\s\\0])${num}(?:[\\s\\0]+${num})?(?:[\\s\\0]+${num})?(?:[\\s\\0]+${num})?[\\s\\0]+(g|rg|k)(?=$|[\\s\\0])`,
    "g",
  );
  for (const match of content.matchAll(color)) {
    const values = match
      .slice(1, 5)
      .filter((value) => value !== undefined)
      .map(Number);
    if (
      match[5] === "g"
        ? values.length !== 1 || values[0] > 0.8
        : match[5] === "rg"
          ? values.length !== 3 || values.every((value) => value > 0.8)
          : values.length !== 4 || values[3] < 0.2
    )
      refuse("unsupported_pdf");
  }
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
    // Initial support is direct text tables only. Images/Form XObjects could
    // contain an additional unenumerated ledger, so they cannot be ignored.
    requireVisibleTextPage(pdf, page);
    const extracted = page.extractText();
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
        error instanceof SourceRejection ? error.reason : "unsupported_pdf",
    };
  }
}
