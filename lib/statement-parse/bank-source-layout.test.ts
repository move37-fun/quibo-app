import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bankSourceLayoutPdf } from "../../test/helpers/bank-source-layout-pdf";
import { sourceStatement } from "../../test/helpers/bank-source-pdf";
import { verifyBankSource } from "./bank-source";

describe("independent source layout enumeration", () => {
  it("checks all permanent graphics fixtures against source truth", async () => {
    const root = "test/fixtures/ai-intake-corpus/13-bank-pdf-graphics";
    const directories = (await readdir(root, { withFileTypes: true })).filter(
      (entry) => entry.isDirectory(),
    );
    expect(directories).toHaveLength(4);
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
  it("accepts bare periods, prefixed currency columns, summaries, regulatory footers and explicitly empty ancillary pages", async () => {
    expect(
      await verifyBankSource(await bankSourceLayoutPdf(), sourceStatement()),
    ).toMatchObject({
      kind: "verified",
      evidence: { pageCount: 3, rowCount: 5 },
    });
  });
  it("groups narratives vertically centered around the dated amount row", async () => {
    expect(
      await verifyBankSource(
        await bankSourceLayoutPdf({ centered: true }),
        sourceStatement(),
      ),
    ).toMatchObject({ kind: "verified" });
  });
  it.each([
    { potAmount: 100 },
    { potPeriod: "01/04/2026 - 31/05/2026" },
    { extraInformation: "Additional payment 10/05/2026 £50.00" },
    { omitRow: true },
    { wrongTotal: true },
    { extraPotAmount: true },
  ])(
    "refuses unaccounted or conflicting financial content: %j",
    async (options) => {
      expect(
        await verifyBankSource(
          await bankSourceLayoutPdf(options),
          sourceStatement(),
        ),
      ).toMatchObject({ kind: "rejected" });
    },
  );
});
