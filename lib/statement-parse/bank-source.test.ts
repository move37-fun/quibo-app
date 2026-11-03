import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PDF,
  PdfArray,
  PdfNumber,
  type PdfObject,
  PdfStream,
} from "@libpdf/core";
import { describe, expect, it } from "vitest";
import {
  bankSourcePdf,
  sourceStatement,
} from "../../test/helpers/bank-source-pdf";
import { verifyBankSource } from "./bank-source";

describe("independent bank PDF source verification", () => {
  it("checks every committed source PDF against its independent source truth", async () => {
    const root = "test/fixtures/ai-intake-corpus/12-running-balance-statements";
    const directories = (await readdir(root, { withFileTypes: true })).filter(
      (entry) => entry.isDirectory(),
    );
    expect(directories).toHaveLength(8);
    for (const directory of directories) {
      const input = join(root, directory.name, "inputs");
      const truth = JSON.parse(
        await readFile(join(input, "source.json"), "utf8"),
      );
      expect(
        await verifyBankSource(
          await readFile(join(input, "bank.pdf")),
          truth.statement,
        ),
        directory.name,
      ).toMatchObject(truth.expectedSourceResult);
    }
  });
  it("rejects page-count resource exhaustion before extracting any page", async () => {
    const pdf = PDF.create();
    for (let i = 0; i < 201; i++) pdf.addPage({ size: "a4" });
    expect(await verifyBankSource(await pdf.save(), sourceStatement())).toEqual(
      { kind: "rejected", reason: "resource_limit" },
    );
  });
  it.each([false, true])(
    "enumerates all source rows using header geometry (signed=%s)",
    async (signed) => {
      const s = sourceStatement();
      const result = await verifyBankSource(
        await bankSourcePdf(s, { signed, rowsPerPage: 2 }),
        s,
      );
      expect(result).toMatchObject({
        kind: "verified",
        evidence: {
          pageCount: 3,
          rowCount: 5,
          currency: "GBP",
          pageNumberCue: true,
          accountNumberLast4: "0099",
          openingBalancePrinted: false,
          closingBalancePrinted: false,
        },
      });
    },
  );
  it("handles reverse order and headerless continuation without losing narrative Type words", async () => {
    const s = sourceStatement();
    s.transactions.reverse();
    expect(
      await verifyBankSource(
        await bankSourcePdf(s, {
          rowsPerPage: 2,
          headerlessContinuation: true,
        }),
        s,
      ),
    ).toMatchObject({ kind: "verified" });
  });
  it("accepts an explicitly identified non-transaction information page", async () => {
    const s = sourceStatement();
    expect(
      await verifyBankSource(
        await bankSourcePdf(s, { informationPage: true }),
        s,
      ),
    ).toMatchObject({
      kind: "verified",
      evidence: { pageCount: 2, rowCount: 5 },
    });
  });
  it.each([
    "first",
    "net-zero pair",
    "swapped",
    "continuation",
    "earliest amount",
    "direction",
    "balance",
    "period",
    "account",
  ])(
    "rejects %s disagreement even when arithmetic could pass",
    async (kind) => {
      const s = sourceStatement();
      const bytes = await bankSourcePdf(s);
      const parsed = structuredClone(s);
      if (kind === "first") parsed.transactions.shift();
      if (kind === "net-zero pair") parsed.transactions.splice(3, 2);
      if (kind === "swapped")
        [parsed.transactions[1], parsed.transactions[2]] = [
          parsed.transactions[2],
          parsed.transactions[1],
        ];
      if (kind === "continuation")
        parsed.transactions[1].description = "CARD TOOL STORE";
      if (kind === "earliest amount")
        parsed.transactions[0].moneyInPence = 99900;
      if (kind === "direction") {
        parsed.transactions[0].moneyOutPence = 100000;
        parsed.transactions[0].moneyInPence = null;
      }
      if (kind === "balance")
        parsed.transactions[0].runningBalancePence = 120001;
      if (kind === "period") parsed.periodStart = "2026-04-30";
      if (kind === "account") parsed.accountNumberLast4 = "9999";
      expect(await verifyBankSource(bytes, parsed)).toMatchObject({
        kind: "rejected",
      });
    },
  );
  it.each([
    { pageNumbers: [1, 3, 3], rowsPerPage: 2 },
    { blankPage: true },
    { extraMoney: true },
    { currency: "EUR" },
    { omitPeriod: true },
  ])(
    "rejects incomplete or unsupported source evidence: %j",
    async (options) => {
      const s = sourceStatement();
      expect(
        await verifyBankSource(await bankSourcePdf(s, options), s),
      ).toMatchObject({ kind: "rejected" });
    },
  );
  it("rejects corrupt, oversized, and image-only PDFs", async () => {
    const s = sourceStatement();
    expect(await verifyBankSource(new Uint8Array([1, 2]), s)).toMatchObject({
      kind: "rejected",
    });
    expect(
      await verifyBankSource(new Uint8Array(15 * 1024 * 1024 + 1), s),
    ).toMatchObject({ kind: "rejected", reason: "resource_limit" });
    const pdf = PDF.create();
    pdf.addPage({ size: "a4" });
    expect(await verifyBankSource(await pdf.save(), s)).toMatchObject({
      kind: "rejected",
    });
  });
});

it.each(["invisible", "white", "covered", "clipped"])(
  "rejects %s source text rather than verifying an invisible ledger",
  async (kind) => {
    const s = sourceStatement();
    const pdf = await PDF.load(await bankSourcePdf(s));
    const page = pdf.getPages()[0];
    const resolve = (ref: Parameters<typeof pdf.context.resolve>[0]) =>
      pdf.context.resolve(ref);
    const change = (object: PdfObject | undefined) => {
      if (object?.type === "ref") return change(resolve(object) ?? undefined);
      if (object instanceof PdfArray) {
        for (const item of object) change(item);
        return;
      }
      if (!(object instanceof PdfStream))
        throw new Error("Missing synthetic content");
      let content = new TextDecoder().decode(object.getDecodedData());
      if (kind === "invisible") content = content.replaceAll("BT", "BT 3 Tr");
      if (kind === "white") content = content.replaceAll("BT", "BT 1 g");
      if (kind === "clipped") content = `0 0 1 1 re W n\n${content}`;
      if (kind === "covered") content += "\n0 g 0 0 600 850 re f";
      object.setData(new TextEncoder().encode(content));
    };
    change(page.dict.get("Contents"));
    expect(await verifyBankSource(await pdf.save(), s)).toEqual({
      kind: "rejected",
      reason: "unsupported_pdf",
    });
  },
);

it("refuses a crop hiding the transaction table", async () => {
  const s = sourceStatement();
  const pdf = await PDF.load(await bankSourcePdf(s));
  pdf
    .getPages()[0]
    .dict.set("CropBox", PdfArray.of(...[0, 700, 595, 842].map(PdfNumber.of)));
  expect(await verifyBankSource(await pdf.save(), s)).toEqual({
    kind: "rejected",
    reason: "unsupported_pdf",
  });
});

it.each(["stroke", "split-white", "off-page"])(
  "refuses %s content that extraction can read but the page cannot display",
  async (kind) => {
    const statement = sourceStatement();
    const pdf = await PDF.load(await bankSourcePdf(statement));
    const page = pdf.getPages()[0];
    const streams: string[] = [];
    const collect = (object: PdfObject | undefined): void => {
      if (object?.type === "ref") {
        collect(pdf.context.resolve(object) ?? undefined);
      } else if (object instanceof PdfArray) {
        for (const item of object) collect(item);
      } else if (object instanceof PdfStream) {
        streams.push(new TextDecoder().decode(object.getDecodedData()));
      }
    };
    collect(page.dict.get("Contents"));
    let content = streams.join("\n");
    let parts: string[];
    if (kind === "split-white") {
      content = content
        .replace(/[\d.]+\s+[\d.]+\s+[\d.]+\s+rg\b/g, "1 g")
        .replace(/[\d.]+\s+g\b/g, "1 g");
      // PDF page content is one logical stream, even across object boundaries.
      parts = content.split(/(?=g\b)/);
    } else {
      parts = [
        kind === "stroke"
          ? `${content}\n0 G 800 w 0 400 m 600 400 l S`
          : `q 1 0 0 1 0 -1000 cm\n${content}\nQ`,
      ];
    }
    page.dict.set(
      "Contents",
      PdfArray.of(
        ...parts.map((part) =>
          pdf.context.register(
            PdfStream.fromDict({}, new TextEncoder().encode(part)),
          ),
        ),
      ),
    );
    expect(await verifyBankSource(await pdf.save(), statement)).toEqual({
      kind: "rejected",
      reason: "unsupported_pdf",
    });
  },
);
